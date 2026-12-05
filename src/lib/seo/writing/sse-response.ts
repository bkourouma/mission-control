/**
 * Réponses en flux (server-sent events) des routes de rédaction : génération d'article et commandes sur la sélection.
 *
 * Protocole : chaque événement est une ligne `data: {JSON}` suivie d'une ligne vide. Le champ `type` vaut :
 * - `start`  : la requête est acceptée (les erreurs de validation, 402 plafond, 503 IA non configurée, 404…
 *              sont renvoyées AVANT l'ouverture du flux, comme des réponses JSON ordinaires) ;
 * - `delta`  : `{ text }`, un fragment de texte à ajouter ;
 * - `done`   : bilan final (contenu selon la route) ;
 * - `error`  : `{ error, status }`, échec en cours de flux (message français, jamais de secret) ; une route peut y ajouter
 *              des champs (`code`, bilan…), ignorés par les lecteurs qui ne les connaissent pas. Un flux qui n'a produit
 *              aucun texte se termine par `error`, jamais par `done`.
 * Un commentaire `: ping` est envoyé régulièrement pour garder la connexion ouverte. La fermeture de la connexion par
 * le navigateur (bouton d'arrêt) annule `signal`, qui doit être transmis à l'appel IA.
 */
import { AiError } from "@/lib/seo/ai/errors";
import type { AiStreamResult, AiTextStream } from "@/lib/seo/ai/types";
import { toHttpError } from "./route-kit";

export type SseEvent = { type: string } & Record<string, unknown>;

export interface SseContext {
  /** Envoie un événement ; sans effet si la connexion est déjà fermée. */
  emit(event: SseEvent): void;
  /** Annulé quand le navigateur ferme la connexion. */
  signal: AbortSignal;
}

export interface SseOptions {
  /** Signal de la requête (`request.signal`) : son annulation arrête le travail. */
  signal?: AbortSignal;
  /** Délai entre deux `: ping` (ms), 15 000 par défaut. */
  heartbeatMs?: number;
  /** Corps du flux ; une exception devient un événement `error`. */
  run(ctx: SseContext): Promise<void>;
}

export const SSE_HEADERS = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-store, no-transform",
  Connection: "keep-alive",
  "X-Accel-Buffering": "no",
  "X-Content-Type-Options": "nosniff",
} as const;

/** Événement `error` d'après une exception (HttpError et erreurs connues traduites, le reste en 500 générique). */
export function errorEvent(err: unknown): SseEvent {
  const http = toHttpError(err);
  if (http) return { type: "error", error: http.message, status: http.status };
  console.error("[sse]", err);
  return { type: "error", error: "Erreur interne du serveur.", status: 500 };
}

export function sseResponse(opts: SseOptions): Response {
  const encoder = new TextEncoder();
  const abort = new AbortController();
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let closed = false;

  const onRequestAbort = () => abort.abort();
  if (opts.signal) {
    if (opts.signal.aborted) abort.abort();
    else opts.signal.addEventListener("abort", onRequestAbort, { once: true });
  }

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const write = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          closed = true;
        }
      };
      const emit = (event: SseEvent) => write(`data: ${JSON.stringify(event)}\n\n`);
      heartbeat = setInterval(() => write(": ping\n\n"), opts.heartbeatMs ?? 15_000);
      try {
        emit({ type: "start" });
        await opts.run({ emit, signal: abort.signal });
      } catch (err) {
        emit(errorEvent(err));
      } finally {
        if (heartbeat) clearInterval(heartbeat);
        opts.signal?.removeEventListener("abort", onRequestAbort);
        if (!closed) {
          closed = true;
          try {
            controller.close();
          } catch {
            // flux déjà fermé par le navigateur
          }
        }
      }
    },
    cancel() {
      closed = true;
      if (heartbeat) clearInterval(heartbeat);
      abort.abort();
    },
  });

  return new Response(stream, { headers: SSE_HEADERS });
}

export interface PumpedStream {
  /** Texte reçu jusqu'ici (complet si le flux est allé au bout). */
  text: string;
  /** Bilan (jetons, coût) quand le flux est allé au bout, sinon null. */
  result: AiStreamResult | null;
  /** Vrai si l'appel a été annulé (bouton d'arrêt, connexion fermée). */
  aborted: boolean;
  /** Erreur survenue en cours de flux (autre qu'une annulation), le texte déjà reçu est conservé dans `text`. */
  error: unknown;
}

/**
 * Parcourt un flux IA en envoyant chaque fragment (`delta`) au navigateur. Ne lève jamais : l'annulation et les erreurs
 * sont rendues dans le résultat, avec le texte déjà reçu (le coût correspondant est déjà enregistré par le client IA).
 */
export async function pumpAiStream(stream: AiTextStream, ctx: SseContext): Promise<PumpedStream> {
  let text = "";
  try {
    for await (const chunk of stream) {
      text += chunk;
      ctx.emit({ type: "delta", text: chunk });
    }
    const result = await stream.result();
    return { text, result, aborted: false, error: null };
  } catch (err) {
    if (err instanceof AiError && err.code === "aborted") return { text, result: null, aborted: true, error: null };
    if (ctx.signal.aborted) return { text, result: null, aborted: true, error: null };
    return { text, result: null, aborted: false, error: err };
  }
}
