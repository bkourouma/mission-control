/**
 * Lecture d'un flux HTTP de texte produit par l'IA.
 *
 * Protocole du serveur (server-sent events) : chaque événement est une ligne `data: {JSON}` suivie d'une ligne vide,
 * le champ `type` valant :
 * - `start`  : le flux est ouvert (rien à afficher) ;
 * - `delta`  : `{ text }`, un fragment à ajouter ;
 * - `done`   : fin normale (pour une commande sur la sélection, `html` contient le texte final nettoyé) ;
 * - `error`  : `{ error, status }`, échec en cours de flux : levé sous forme d'`ApiError(status, error)`.
 * Les lignes de commentaire (`: ping`) sont ignorées.
 *
 * Un flux qui se ferme sans `done` ni `error` est une coupure de connexion : elle est levée comme une erreur.
 * Toute autre réponse (pas de `text/event-stream`) est lue comme du texte brut, fragment par fragment.
 *
 * Les fonctions d'analyse sont pures (testées sur des chaînes) ; `readTextStream` les branche sur un `Response`.
 */
import { ApiError } from "@/lib/api-client";

/** Résultat de l'analyse d'un événement SSE complet. */
export type SseOutcome =
  | { kind: "fragment"; text: string }
  | { kind: "done"; html: string | null }
  | { kind: "error"; status: number; message: string }
  | { kind: "ignore" };

export const DEFAULT_STREAM_ERROR = "Le flux a été interrompu par le serveur.";
export const STREAM_CUT_ERROR = "La connexion a été interrompue avant la fin du texte. Le texte déjà reçu est conservé.";

/** Unifie les fins de ligne (`\r\n` et `\r` deviennent `\n`). */
export function normalizeNewlines(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

/**
 * Sépare un tampon SSE en événements complets (séparés par une ligne vide) et en reste incomplet.
 * Le tampon doit déjà avoir ses fins de ligne unifiées.
 */
export function splitSseBlocks(buffer: string): { blocks: string[]; rest: string } {
  const parts = buffer.split("\n\n");
  const rest = parts.pop() ?? "";
  return { blocks: parts.filter((b) => b.length > 0), rest };
}

/** Champs `event` et `data` d'un événement (les `data:` successifs sont réunis par un saut de ligne). */
export function parseSseBlock(block: string): { event: string | null; data: string | null } {
  let event: string | null = null;
  const data: string[] = [];
  for (const line of normalizeNewlines(block).split("\n")) {
    if (line === "" || line.startsWith(":")) continue;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") event = value.trim();
    else if (field === "data") data.push(value);
  }
  return { event, data: data.length > 0 ? data.join("\n") : null };
}

function asRecord(data: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(data);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Interprète un événement SSE complet. Une donnée qui n'est pas du JSON du protocole est ignorée. */
export function interpretSseBlock(block: string): SseOutcome {
  const { data } = parseSseBlock(block);
  if (data === null) return { kind: "ignore" };
  const event = asRecord(data.trim());
  if (!event) return { kind: "ignore" };
  switch (event.type) {
    case "delta":
      return typeof event.text === "string" && event.text !== "" ? { kind: "fragment", text: event.text } : { kind: "ignore" };
    case "done":
      return { kind: "done", html: typeof event.html === "string" ? event.html : null };
    case "error": {
      const message = typeof event.error === "string" && event.error.trim() ? event.error.trim() : DEFAULT_STREAM_ERROR;
      const status = typeof event.status === "number" && Number.isInteger(event.status) && event.status >= 400 && event.status <= 599 ? event.status : 500;
      return { kind: "error", status, message };
    }
    default:
      return { kind: "ignore" };
  }
}

/** Analyseur incrémental : reçoit des morceaux de texte quelconques et rend les résultats des événements complets. */
export class SseParser {
  private buffer = "";

  /** Ajoute un morceau de texte ; renvoie les résultats des événements désormais complets. */
  push(chunk: string): SseOutcome[] {
    // Un `\r` en fin de morceau peut précéder un `\n` du morceau suivant : on le garde en attente.
    this.buffer += chunk;
    let pending = "";
    if (this.buffer.endsWith("\r")) {
      pending = "\r";
      this.buffer = this.buffer.slice(0, -1);
    }
    const { blocks, rest } = splitSseBlocks(normalizeNewlines(this.buffer));
    this.buffer = rest + pending;
    return blocks.map(interpretSseBlock);
  }

  /** Fin du flux : l'éventuel dernier événement non terminé par une ligne vide est interprété. */
  flush(): SseOutcome[] {
    const last = normalizeNewlines(this.buffer).trim() === "" ? "" : normalizeNewlines(this.buffer);
    this.buffer = "";
    return last ? [interpretSseBlock(last)] : [];
  }
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || error.name === "CanceledError");
}

/**
 * Lit le corps d'une réponse comme un flux de fragments de texte.
 *
 * - L'annulation par `signal` met fin à l'itération SANS erreur.
 * - Un événement `error` du serveur est levé en `ApiError(status, message)` (402 plafond, 503 IA non configurée…).
 * - À la fin (`done`), le `html` final prime s'il prolonge le texte déjà reçu : seul le complément manquant est rendu ;
 *   s'il diffère (texte nettoyé par le serveur), les fragments déjà rendus sont conservés, car un flux ne peut que
 *   compléter. Sans aucun fragment reçu, le `html` final est rendu en entier.
 * - `options.onDone` reçoit le `html` final de `done` (nul s'il est absent), une seule fois, à la fin normale du flux.
 * - Un flux fermé avant `done` est une coupure : `ApiError(502)`.
 */
export async function* readTextStream(response: Response, signal?: AbortSignal, options: { onDone?: (finalHtml: string | null) => void } = {}): AsyncIterable<string> {
  if (!response.body || signal?.aborted) return;
  const isSse = (response.headers.get("content-type") ?? "").toLowerCase().includes("text/event-stream");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  const parser = isSse ? new SseParser() : null;
  const onAbort = () => {
    reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  let received = "";
  let finished = false;
  try {
    while (true) {
      if (signal?.aborted) return;
      let result: ReadableStreamReadResult<Uint8Array>;
      try {
        result = await reader.read();
      } catch (error) {
        if (signal?.aborted || isAbort(error)) return;
        throw new ApiError(502, STREAM_CUT_ERROR);
      }
      if (signal?.aborted) return;
      const text = result.done ? decoder.decode() : decoder.decode(result.value, { stream: true });
      if (parser) {
        const outcomes = [...parser.push(text), ...(result.done ? parser.flush() : [])];
        for (const outcome of outcomes) {
          if (outcome.kind === "error") throw new ApiError(outcome.status, outcome.message);
          if (outcome.kind === "done") {
            const html = outcome.html;
            if (html && html.length > received.length && (received === "" || html.startsWith(received))) {
              yield html.slice(received.length);
            }
            finished = true;
            options.onDone?.(html);
            return;
          }
          if (outcome.kind === "fragment") {
            received += outcome.text;
            yield outcome.text;
          }
        }
        if (result.done) throw new ApiError(502, STREAM_CUT_ERROR);
      } else {
        if (text !== "") yield text;
        if (result.done) {
          finished = true;
          return;
        }
      }
    }
  } finally {
    signal?.removeEventListener("abort", onAbort);
    if (!finished) reader.cancel().catch(() => undefined);
  }
}
