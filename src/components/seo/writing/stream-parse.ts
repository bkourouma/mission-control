/**
 * Lecture tolérante d'un flux HTTP de texte produit par l'IA.
 *
 * Deux formes sont acceptées :
 * - `text/event-stream` (SSE) : lignes `data:`, commentaires `:` ignorés, `event: error` qui lève une erreur,
 *   `[DONE]` qui termine le flux ; une donnée JSON `{ text | delta | content }` fournit le fragment,
 *   toute autre donnée est un fragment brut ;
 * - tout autre type : le corps est lu comme du texte brut, fragment par fragment (décodage UTF-8 en flux,
 *   caractères multi-octets coupés entre deux paquets gérés).
 *
 * Les fonctions d'analyse sont pures (testées sur des chaînes) ; `readTextStream` les branche sur un `Response`.
 */

/** Résultat de l'analyse d'un événement SSE complet. */
export type SseOutcome =
  | { kind: "fragment"; text: string }
  | { kind: "done" }
  | { kind: "error"; message: string }
  | { kind: "ignore" };

const DEFAULT_STREAM_ERROR = "Le flux a été interrompu par le serveur.";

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

/** Fragment contenu dans une donnée : champ `text`, `delta` ou `content` d'un objet JSON, sinon la donnée brute. */
export function extractFragment(data: string): string {
  const trimmed = data.trim();
  if (trimmed.startsWith("{")) {
    try {
      const value: unknown = JSON.parse(trimmed);
      if (value && typeof value === "object") {
        const record = value as Record<string, unknown>;
        for (const key of ["text", "delta", "content"]) {
          if (typeof record[key] === "string") return record[key] as string;
        }
        return ""; // objet JSON sans texte (métadonnées, usage…) : rien à afficher
      }
    } catch {
      /* pas du JSON : fragment brut */
    }
  }
  return data;
}

function errorMessage(data: string | null): string {
  if (!data) return DEFAULT_STREAM_ERROR;
  const trimmed = data.trim();
  if (trimmed.startsWith("{")) {
    try {
      const value: unknown = JSON.parse(trimmed);
      if (value && typeof value === "object") {
        const record = value as Record<string, unknown>;
        for (const key of ["error", "message", "text"]) {
          const v = record[key];
          if (typeof v === "string" && v.trim()) return v.trim();
        }
        return DEFAULT_STREAM_ERROR;
      }
    } catch {
      /* texte brut */
    }
  }
  return trimmed || DEFAULT_STREAM_ERROR;
}

/** Interprète un événement SSE complet. */
export function interpretSseBlock(block: string): SseOutcome {
  const { event, data } = parseSseBlock(block);
  if (event === "error") return { kind: "error", message: errorMessage(data) };
  if (data === null) return { kind: "ignore" };
  if (data.trim() === "[DONE]") return { kind: "done" };
  const text = extractFragment(data);
  return text === "" ? { kind: "ignore" } : { kind: "fragment", text };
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
 * L'annulation par `signal` met fin à l'itération SANS erreur. Une erreur annoncée par le serveur
 * (événement SSE `error`) est levée sous forme d'`Error` avec son message.
 */
export async function* readTextStream(response: Response, signal?: AbortSignal): AsyncIterable<string> {
  if (!response.body || signal?.aborted) return;
  const isSse = (response.headers.get("content-type") ?? "").toLowerCase().includes("text/event-stream");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  const parser = isSse ? new SseParser() : null;
  const onAbort = () => {
    reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  let finished = false;
  try {
    while (true) {
      if (signal?.aborted) return;
      let result: ReadableStreamReadResult<Uint8Array>;
      try {
        result = await reader.read();
      } catch (error) {
        if (signal?.aborted || isAbort(error)) return;
        throw error;
      }
      if (signal?.aborted) return;
      const text = result.done ? decoder.decode() : decoder.decode(result.value, { stream: true });
      if (parser) {
        const outcomes = [...parser.push(text), ...(result.done ? parser.flush() : [])];
        for (const outcome of outcomes) {
          if (outcome.kind === "error") throw new Error(outcome.message);
          if (outcome.kind === "done") return; // le `finally` ferme le corps
          if (outcome.kind === "fragment") yield outcome.text;
        }
      } else if (text !== "") {
        yield text;
      }
      if (result.done) {
        finished = true;
        return;
      }
    }
  } finally {
    signal?.removeEventListener("abort", onAbort);
    if (!finished) reader.cancel().catch(() => undefined);
  }
}
