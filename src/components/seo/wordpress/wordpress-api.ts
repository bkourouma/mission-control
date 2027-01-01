/** Client navigateur de la publication WordPress (aucun identifiant ne revient du serveur). */
import { api } from "@/lib/api-client";
import { readableMessage } from "@/components/seo/backlinks/hidden-message";
import type {
  WordPressConnectionDto,
  WordPressConnectionInput,
  WordPressErrorCode,
  WordPressPublishRequest,
  WordPressPublishResultDto,
  WordPressPublishStateDto,
  WordPressTermsDto,
  WordPressTestDto,
} from "@/lib/seo/wordpress/types";

export class WordPressApiError extends Error {
  readonly status: number;
  readonly code?: WordPressErrorCode;
  /** Adresse publique de l'article quand il est déjà en ligne (code ALREADY_LIVE) ; sinon absente. */
  readonly liveUrl?: string;
  constructor(status: number, message: string, code?: WordPressErrorCode, liveUrl?: string) {
    super(message);
    this.name = "WordPressApiError";
    this.status = status;
    this.code = code;
    this.liveUrl = liveUrl;
  }
}

const base = (siteId: string) => `/api/seo/${encodeURIComponent(siteId)}/wordpress`;
const publishUrl = (siteId: string, documentId: string) =>
  `/api/seo/${encodeURIComponent(siteId)}/redaction/documents/${encodeURIComponent(documentId)}/publier`;

export function getConnection(siteId: string): Promise<WordPressConnectionDto> {
  return api<WordPressConnectionDto>(base(siteId));
}

export function saveConnection(siteId: string, input: WordPressConnectionInput): Promise<WordPressConnectionDto> {
  return api<WordPressConnectionDto>(base(siteId), { method: "PUT", body: input });
}

export async function deleteConnection(siteId: string): Promise<void> {
  await api<void>(base(siteId), { method: "DELETE" });
}

/** Sans argument : teste la connexion enregistrée ; sinon teste les valeurs données avant l'enregistrement. */
export function testConnection(
  siteId: string,
  input?: { siteUrl: string; username: string; appPassword: string },
): Promise<WordPressTestDto> {
  return api<WordPressTestDto>(`${base(siteId)}/test`, { method: "POST", ...(input ? { body: input } : {}) });
}

export function getTerms(siteId: string): Promise<WordPressTermsDto> {
  return api<WordPressTermsDto>(`${base(siteId)}/terms`);
}

export function getPublishState(siteId: string, documentId: string): Promise<WordPressPublishStateDto> {
  return api<WordPressPublishStateDto>(publishUrl(siteId, documentId));
}

export async function publishDocument(
  siteId: string,
  documentId: string,
  request: WordPressPublishRequest,
): Promise<WordPressPublishResultDto> {
  const res = await fetch(publishUrl(siteId, documentId), {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
  if (!res.ok) {
    let message = `Erreur ${res.status}`;
    let code: WordPressErrorCode | undefined;
    let liveUrl: string | undefined;
    try {
      const data = (await res.json()) as { error?: unknown; code?: unknown; liveUrl?: unknown };
      if (typeof data.error === "string" && data.error) message = data.error;
      if (typeof data.code === "string") code = data.code as WordPressErrorCode;
      if (typeof data.liveUrl === "string" && data.liveUrl) liveUrl = data.liveUrl;
    } catch {
      /* réponse non JSON */
    }
    throw new WordPressApiError(res.status, message, code, liveUrl);
  }
  return (await res.json()) as WordPressPublishResultDto;
}

/** Message affichable pour toute erreur (jamais de détail technique). */
export function apiErrorMessage(e: unknown, fallback: string): string {
  if (!(e instanceof Error) || !e.message) return fallback;
  // Un message codé est rédigé par la couche WordPress (détail du site compris) ; les autres sont filtrés.
  return e instanceof WordPressApiError && e.code ? e.message : readableMessage("wordpress", e instanceof WordPressApiError ? e.status : null, e.message);
}
