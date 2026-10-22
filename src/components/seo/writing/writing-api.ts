/**
 * Accès réel aux données de la rédaction : routes d'API du site.
 *
 * Routes prévues (à confirmer lors du branchement sur le serveur) ; base `/api/seo/{siteId}/redaction` :
 * - GET / PUT            `/profil`
 * - GET / POST           `/documents`
 * - GET / PATCH / DELETE `/documents/{id}`
 * - GET / POST           `/documents/{id}/versions`
 * - GET                  `/documents/{id}/versions/{versionId}`
 * - POST                 `/documents/{id}/versions/{versionId}/restaurer`
 * - POST                 `/documents/{id}/brief`
 * - POST (flux)          `/documents/{id}/generation` et `/documents/{id}/commande`
 * - POST                 `/documents/{id}/titres`
 * - POST                 `/optimisation`
 * - GET (fichier)        `/documents/{id}/export?format=docx|html`
 *
 * Les réponses enveloppées (`{ document }`, `{ documents }`…) ou nues sont toutes acceptées.
 * Les erreurs sont des `ApiError` (le corps `{ error }` du serveur donne le message ; 402 et 503 sont conservés tels quels).
 */
import { ApiError, api } from "@/lib/api-client";
import {
  EMPTY_WRITING_PROFILE,
  contentBriefSchema,
  siteWritingProfileSchema,
  type ContentBrief,
  type PageSuggestion,
  type SiteWritingProfile,
  type TitleDescriptionProposals,
  type WritingDocumentDto,
  type WritingDocumentSummary,
  type WritingVersionDto,
  type WritingVersionSummary,
} from "@/lib/seo/writing/types";
import type { ExportFormat, PageOptimizationResult, WritingApi, WritingExportFile } from "./api-types";
import { readTextStream } from "./stream-parse";

const UNEXPECTED = "Réponse inattendue du serveur.";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || error.name === "CanceledError");
}

/** Cherche la valeur sous l'une des clés d'enveloppe ; sinon la réponse elle-même (forme nue). */
export function unwrap(raw: unknown, ...keys: string[]): unknown {
  if (isRecord(raw)) {
    for (const key of keys) {
      if (key in raw) return raw[key];
    }
  }
  return raw;
}

function unwrapList<T>(raw: unknown, key: string): T[] {
  const value = unwrap(raw, key);
  if (!Array.isArray(value)) throw new ApiError(502, UNEXPECTED);
  return value as T[];
}

function unwrapObject<T>(raw: unknown, ...keys: string[]): T {
  const value = unwrap(raw, ...keys);
  if (!isRecord(value)) throw new ApiError(502, UNEXPECTED);
  return value as unknown as T;
}

export function parseProfile(raw: unknown): SiteWritingProfile {
  const value = unwrap(raw, "profile", "profil");
  if (value === null || value === undefined) return { ...EMPTY_WRITING_PROFILE };
  if (!isRecord(value)) throw new ApiError(502, UNEXPECTED);
  const parsed = siteWritingProfileSchema.safeParse({ ...EMPTY_WRITING_PROFILE, ...value });
  if (!parsed.success) throw new ApiError(502, UNEXPECTED);
  return parsed.data;
}

export function parseBrief(raw: unknown): ContentBrief {
  const value = unwrap(raw, "brief");
  if (!isRecord(value)) throw new ApiError(502, UNEXPECTED);
  return contentBriefSchema.parse(value) as ContentBrief;
}

/** Erreur HTTP d'une réponse déjà reçue : message `{ error }` du serveur, sinon « Erreur 500 ». */
export async function errorFromResponse(res: Response): Promise<ApiError> {
  let message = `Erreur ${res.status}`;
  try {
    const body = (await res.json()) as { error?: unknown };
    if (typeof body.error === "string" && body.error.trim()) message = body.error;
  } catch {
    /* réponse non JSON */
  }
  return new ApiError(res.status, message);
}

/** Nom de fichier d'un en-tête `Content-Disposition` (`filename*` prioritaire), ou `null`. */
export function fileNameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const star = /filename\*\s*=\s*utf-8''([^;]+)/i.exec(header);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ""));
    } catch {
      /* repli sur filename= */
    }
  }
  const plain = /filename\s*=\s*(?:"([^"]+)"|([^;]+))/i.exec(header);
  const name = (plain?.[1] ?? plain?.[2] ?? "").trim();
  return name || null;
}

export function createRemoteWritingApi(siteId: string): WritingApi {
  const base = `/api/seo/${encodeURIComponent(siteId)}/redaction`;
  const documentUrl = (id: string) => `${base}/documents/${encodeURIComponent(id)}`;
  const versionUrl = (id: string, versionId: string) => `${documentUrl(id)}/versions/${encodeURIComponent(versionId)}`;

  /** Flux POST : l'erreur HTTP est levée avant le premier fragment ; l'annulation termine sans erreur. */
  async function* postStream(url: string, body: unknown, signal?: AbortSignal): AsyncIterable<string> {
    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json", Accept: "text/event-stream, text/plain" },
        body: JSON.stringify(body ?? {}),
        signal,
      });
    } catch (error) {
      if (signal?.aborted || isAbort(error)) return;
      throw error;
    }
    if (!res.ok) throw await errorFromResponse(res);
    yield* readTextStream(res, signal);
  }

  return {
    demo: false,

    async getProfile() {
      return parseProfile(await api<unknown>(`${base}/profil`));
    },
    async saveProfile(profile) {
      return parseProfile(await api<unknown>(`${base}/profil`, { method: "PUT", body: profile }));
    },

    async listDocuments() {
      return unwrapList<WritingDocumentSummary>(await api<unknown>(`${base}/documents`), "documents");
    },
    async createDocument(request) {
      return unwrapObject<WritingDocumentDto>(await api<unknown>(`${base}/documents`, { method: "POST", body: request }), "document");
    },
    async getDocument(documentId) {
      return unwrapObject<WritingDocumentDto>(await api<unknown>(documentUrl(documentId)), "document");
    },
    async updateDocument(documentId, request) {
      return unwrapObject<WritingDocumentDto>(await api<unknown>(documentUrl(documentId), { method: "PATCH", body: request }), "document");
    },
    async deleteDocument(documentId) {
      await api<unknown>(documentUrl(documentId), { method: "DELETE" });
    },

    async listVersions(documentId) {
      return unwrapList<WritingVersionSummary>(await api<unknown>(`${documentUrl(documentId)}/versions`), "versions");
    },
    async saveVersion(documentId, request) {
      return unwrapObject<WritingVersionDto>(
        await api<unknown>(`${documentUrl(documentId)}/versions`, { method: "POST", body: request }),
        "version",
      );
    },
    async getVersion(documentId, versionId) {
      return unwrapObject<WritingVersionDto>(await api<unknown>(versionUrl(documentId, versionId)), "version");
    },
    async restoreVersion(documentId, versionId) {
      return unwrapObject<WritingDocumentDto>(
        await api<unknown>(`${versionUrl(documentId, versionId)}/restaurer`, { method: "POST" }),
        "document",
      );
    },

    async buildBrief(documentId, request, signal) {
      return parseBrief(await api<unknown>(`${documentUrl(documentId)}/brief`, { method: "POST", body: request ?? {}, signal }));
    },

    generateArticle(documentId, signal) {
      return postStream(`${documentUrl(documentId)}/generation`, {}, signal);
    },
    runSelectionCommand(documentId, request, signal) {
      return postStream(`${documentUrl(documentId)}/commande`, request, signal);
    },

    async proposeTitles(documentId, request, signal) {
      return unwrapObject<TitleDescriptionProposals>(
        await api<unknown>(`${documentUrl(documentId)}/titres`, { method: "POST", body: request, signal }),
        "proposals",
        "propositions",
      );
    },
    async optimizePage(request, signal) {
      const raw = await api<unknown>(`${base}/optimisation`, { method: "POST", body: request, signal });
      const document = unwrapObject<WritingDocumentDto>(isRecord(raw) ? raw.document : null);
      const suggestions = isRecord(raw) && Array.isArray(raw.suggestions) ? (raw.suggestions as PageSuggestion[]) : null;
      if (!suggestions) throw new ApiError(502, UNEXPECTED);
      const result: PageOptimizationResult = { document, suggestions };
      return result;
    },

    async exportDocument(documentId, format: ExportFormat): Promise<WritingExportFile> {
      const res = await fetch(`${documentUrl(documentId)}/export?format=${encodeURIComponent(format)}`, { cache: "no-store" });
      if (!res.ok) throw await errorFromResponse(res);
      const blob = await res.blob();
      const fileName = fileNameFromDisposition(res.headers.get("content-disposition")) ?? `document.${format}`;
      return { blob, fileName };
    },
  };
}
