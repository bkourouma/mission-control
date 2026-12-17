/**
 * Appels HTTP de l'écran « Discussion » (module non React) : JSON via `api`, flux SSE via `fetch` + `ChatEventParser`.
 * Contrat : voir `/api/seo/superviseur/chat/*`.
 */
import { api, ApiError } from "@/lib/api-client";
import { hardNavigate } from "@/lib/navigate";
import { ChatEventParser, type ChatEvent } from "@/lib/seo/chat/evenements";
import type { ChatConversationDto, ChatConversationReponse, ChatEtatDto } from "./chat-types";
import { LIBELLES } from "./chat-libelles";

export const CHAT_API_BASE = "/api/seo/superviseur/chat";

// ── URL (pures) ───────────────────────────────────────────────

export function urlConversations(opts: { archivees?: boolean; siteId?: string } = {}): string {
  const params = new URLSearchParams();
  params.set("archivees", opts.archivees ? "1" : "0");
  if (opts.siteId) params.set("siteId", opts.siteId);
  return `${CHAT_API_BASE}/conversations?${params.toString()}`;
}

export function urlConversation(id: string): string {
  return `${CHAT_API_BASE}/conversations/${encodeURIComponent(id)}`;
}

export function urlMessages(id: string): string {
  return `${urlConversation(id)}/messages`;
}

export function urlConfirmer(id: string, appelId: string): string {
  return `${urlConversation(id)}/appels/${encodeURIComponent(appelId)}/confirmer`;
}

export function urlRefuser(id: string, appelId: string): string {
  return `${urlConversation(id)}/appels/${encodeURIComponent(appelId)}/refuser`;
}

// ── Appels JSON ───────────────────────────────────────────────

export function fetchChatEtat(): Promise<ChatEtatDto> {
  return api<ChatEtatDto>(`${CHAT_API_BASE}/etat`);
}

export function saveChatPlafond(plafondUsd: number | null): Promise<ChatEtatDto> {
  return api<ChatEtatDto>(`${CHAT_API_BASE}/etat`, { method: "PUT", body: { plafondUsd } });
}

export async function fetchChatConversations(opts: { archivees?: boolean; siteId?: string } = {}): Promise<ChatConversationDto[]> {
  const res = await api<{ conversations: ChatConversationDto[] }>(urlConversations(opts));
  return res.conversations;
}

export async function createChatConversation(input: { titre?: string | null; siteId?: string | null } = {}): Promise<ChatConversationDto> {
  const res = await api<{ conversation: ChatConversationDto }>(`${CHAT_API_BASE}/conversations`, { method: "POST", body: input });
  return res.conversation;
}

export function fetchChatConversation(id: string): Promise<ChatConversationReponse> {
  return api<ChatConversationReponse>(urlConversation(id));
}

export async function patchChatConversation(id: string, patch: { titre?: string; archivee?: boolean }): Promise<ChatConversationDto> {
  const res = await api<{ conversation: ChatConversationDto }>(urlConversation(id), { method: "PATCH", body: patch });
  return res.conversation;
}

export function deleteChatConversation(id: string): Promise<{ ok: true }> {
  return api<{ ok: true }>(urlConversation(id), { method: "DELETE" });
}

// ── Flux ──────────────────────────────────────────────────────

/** Le flux s'est fermé (ou a échoué en lecture) avant `done` / `error`. */
export class FluxCoupeError extends Error {
  constructor() {
    super(LIBELLES.coupure);
    this.name = "FluxCoupeError";
  }
}

function estAbandon(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || error.name === "CanceledError");
}

/** Ouvre une requête POST de flux ; lève `ApiError` si la réponse n'est pas ok, avant toute lecture. */
async function ouvrirFlux(url: string, contenu: string | undefined, signal?: AbortSignal, piecesJointes: readonly string[] = []): Promise<AsyncIterable<ChatEvent>> {
  const avecCorps = contenu !== undefined;
  const res = await globalThis.fetch(url, {
    method: "POST",
    cache: "no-store",
    headers: { Accept: "text/event-stream", ...(avecCorps ? { "Content-Type": "application/json" } : {}) },
    body: avecCorps ? JSON.stringify(piecesJointes.length > 0 ? { contenu, piecesJointes } : { contenu }) : undefined,
    signal,
  });
  if (res.status === 401 && typeof window !== "undefined" && !window.location.pathname.startsWith("/login")) {
    hardNavigate(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
  }
  if (!res.ok) {
    let message = `Erreur ${res.status}`;
    let code: string | undefined;
    let errBody: Record<string, unknown> | undefined;
    try {
      const parsed = (await res.json()) as Record<string, unknown> | null;
      if (parsed && typeof parsed === "object") {
        errBody = parsed;
        if (typeof parsed.error === "string") message = parsed.error;
        if (typeof parsed.code === "string") code = parsed.code;
      }
    } catch {
      /* réponse non JSON */
    }
    throw new ApiError(res.status, message, code, errBody);
  }
  return lireFluxChat(res, signal);
}

export function envoyerMessage(conversationId: string, contenu: string, signal?: AbortSignal, piecesJointes: readonly string[] = []): Promise<AsyncIterable<ChatEvent>> {
  return ouvrirFlux(urlMessages(conversationId), contenu, signal, piecesJointes);
}

export function confirmerAppel(conversationId: string, appelId: string, signal?: AbortSignal): Promise<AsyncIterable<ChatEvent>> {
  return ouvrirFlux(urlConfirmer(conversationId, appelId), undefined, signal);
}

export function refuserAppel(conversationId: string, appelId: string, signal?: AbortSignal): Promise<AsyncIterable<ChatEvent>> {
  return ouvrirFlux(urlRefuser(conversationId, appelId), undefined, signal);
}

/**
 * Lit le corps d'une réponse SSE et rend chaque événement décodé, dans l'ordre. Se termine après le premier `done` ou `error`.
 * Corps fermé sans fin, erreur de lecture ou absence de corps : `FluxCoupeError`. Annulation par `signal` : fin silencieuse.
 */
export async function* lireFluxChat(response: Response, signal?: AbortSignal): AsyncIterable<ChatEvent> {
  if (signal?.aborted) return;
  if (!response.body) throw new FluxCoupeError();
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  const parser = new ChatEventParser();
  const onAbort = () => {
    reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  let fini = false;
  try {
    while (true) {
      if (signal?.aborted) return;
      let result: ReadableStreamReadResult<Uint8Array>;
      try {
        result = await reader.read();
      } catch (error) {
        if (signal?.aborted || estAbandon(error)) return;
        throw new FluxCoupeError();
      }
      if (signal?.aborted) return;
      const texte = result.done ? decoder.decode() : decoder.decode(result.value, { stream: true });
      const evenements = [...parser.push(texte), ...(result.done ? parser.flush() : [])];
      for (const evt of evenements) {
        yield evt;
        if (evt.type === "done" || evt.type === "error") {
          fini = true;
          return;
        }
      }
      if (result.done) throw new FluxCoupeError();
    }
  } finally {
    signal?.removeEventListener("abort", onAbort);
    if (!fini) reader.cancel().catch(() => undefined);
    try {
      reader.releaseLock();
    } catch {
      /* lecture encore en attente : sans importance */
    }
  }
}
