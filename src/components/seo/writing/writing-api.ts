/**
 * Accès réel aux données de la rédaction : routes d'API du site, base `/api/seo/{siteId}/redaction`.
 *
 * - GET / PUT            `/fiche-site`                          `{ profile, exists, updatedAt }`
 * - GET / POST           `/documents`                           `{ documents }` ; `{ document }` (201)
 * - GET / PATCH / DELETE `/documents/{id}`                      `{ document }` ; `{ ok }`
 * - GET / POST           `/documents/{id}/versions`             `{ versions }` ; `{ document, version }` (201, version sans contenu)
 * - GET                  `/documents/{id}/versions/{versionId}` `{ version }`
 * - POST                 `/documents/{id}/versions/{versionId}/restaurer`   `{ document, version }`
 * - GET                  `/documents/{id}/brief/devis`          `{ quote }` (devis du brief, aucune dépense)
 * - POST                 `/documents/{id}/brief`                `{ brief, … }` (`maxCostUsd` : 409 `cost_changed` + `quote`)
 * - GET                  `/documents/{id}/generer`              `{ quote }` (devis de l'article, aucun appel IA)
 * - POST (flux SSE)      `/documents/{id}/generer` (`maxCostUsd` : 409 `cost_changed` + `quote`) et `/documents/{id}/commande`
 * - POST                 `/titres`                              `{ titles, descriptions, … }`
 * - POST                 `/optimiser`                           `{ document, suggestions, … }` (201)
 * - POST                 `/documents/{id}/liens-internes`       `{ status, auditFinishedAt, pageCount, truncated, outgoing, incoming, knownUrls, alreadyLinkedUrls }` (aucune écriture)
 * - GET (fichier)        `/documents/{id}/export?format=docx|html`
 * - GET / POST           `/documents/{id}/originalite`          `{ latest, history }` ; `{ run }`
 * - GET                  `/documents/{id}/originalite/devis`    `{ quote }` (`?paraphrase=1` : devis incluant l'IA)
 * - POST                 `/documents/{id}/originalite/reecriture/devis`  `RewriteQuoteView`
 * - POST                 `/documents/{id}/originalite/reecriture`        `RewriteResult`
 *
 * Les erreurs sont des `ApiError` (le corps `{ error }` du serveur donne le message ; 402 et 503 sont conservés tels
 * quels). Un serveur injoignable donne une `ApiError` de statut 0 avec un message français ; une session expirée (401)
 * renvoie à la connexion, comme le client d'API commun.
 */
import { ApiError, api } from "@/lib/api-client";
import { hardNavigate } from "@/lib/navigate";
import {
  originalityOverviewSchema,
  originalityQuoteSchema,
  originalityRunSchema,
  rewriteQuoteViewSchema,
  rewriteResultSchema,
  type OriginalityOverview,
  type OriginalityQuoteView,
} from "@/lib/seo/originality/schemas";
import type { OriginalityRun, RewriteQuoteView, RewriteResult } from "@/lib/seo/originality/types";
import {
  EMPTY_WRITING_PROFILE,
  contentBriefSchema,
  siteWritingProfileSchema,
  type ContentBrief,
  type LengthProposal,
  type PageSuggestion,
  type SiteWritingProfile,
  type TitleDescriptionProposals,
  type WritingDocumentDto,
  type WritingDocumentSummary,
  type WritingVersionDto,
  type WritingVersionSummary,
} from "@/lib/seo/writing/types";
import type { ExportFormat, InternalLinksResponse, PageOptimizationResult, SelectionStreamOptions, WritingApi, WritingExportFile } from "./api-types";
import { parseBriefQuote } from "./brief-logic";
import { parseGenerationQuote } from "./generation-logic";
import { readTextStream } from "./stream-parse";

const UNEXPECTED = "Réponse inattendue du serveur.";
export const NETWORK_ERROR_MESSAGE = "Impossible de joindre le serveur. Vérifiez votre connexion, puis réessayez.";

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
  const parsed = contentBriefSchema.safeParse(value);
  if (!parsed.success) throw new ApiError(502, UNEXPECTED);
  return parsed.data as ContentBrief;
}

/** Propositions de titres et de descriptions : `{ titles, descriptions }` (les autres champs de la réponse sont écartés). */
export function parseProposals(raw: unknown): TitleDescriptionProposals {
  const value = unwrapObject<Record<string, unknown>>(raw, "proposals", "propositions");
  if (!Array.isArray(value.titles) || !Array.isArray(value.descriptions)) throw new ApiError(502, UNEXPECTED);
  return { titles: value.titles as LengthProposal[], descriptions: value.descriptions as LengthProposal[] };
}

/** Dernier relevé d'originalité et historique : `{ latest, history }` ; toute forme inattendue donne une erreur 502. */
export function parseOriginalityOverview(raw: unknown): OriginalityOverview {
  const parsed = originalityOverviewSchema.safeParse(raw);
  if (!parsed.success) throw new ApiError(502, UNEXPECTED);
  return parsed.data;
}

/** Devis d'originalité : `{ quote }` (ou la forme nue). */
export function parseOriginalityQuote(raw: unknown): OriginalityQuoteView {
  const parsed = originalityQuoteSchema.safeParse(unwrap(raw, "quote", "devis"));
  if (!parsed.success) throw new ApiError(502, UNEXPECTED);
  return parsed.data;
}

/** Relevé d'originalité lancé : `{ run }` (ou la forme nue). */
export function parseOriginalityRun(raw: unknown): OriginalityRun {
  const parsed = originalityRunSchema.safeParse(unwrap(raw, "run", "releve"));
  if (!parsed.success) throw new ApiError(502, UNEXPECTED);
  return parsed.data;
}

/** Devis de réécriture : `RewriteQuoteView` nu (ou sous `{ quote }`). */
export function parseRewriteQuote(raw: unknown): RewriteQuoteView {
  const parsed = rewriteQuoteViewSchema.safeParse(unwrap(raw, "quote", "devis"));
  if (!parsed.success) throw new ApiError(502, UNEXPECTED);
  return parsed.data;
}

/** Propositions de réécriture : `RewriteResult` nu (ou sous `{ result }`). */
export function parseRewriteResult(raw: unknown): RewriteResult {
  const parsed = rewriteResultSchema.safeParse(unwrap(raw, "result", "resultat"));
  if (!parsed.success) throw new ApiError(502, UNEXPECTED);
  return parsed.data;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) throw new ApiError(502, UNEXPECTED);
  return value as string[];
}

function objectList<T>(value: unknown, requiredStrings: readonly string[]): T[] {
  if (!Array.isArray(value)) throw new ApiError(502, UNEXPECTED);
  for (const item of value) {
    if (!isRecord(item) || requiredStrings.some((key) => typeof item[key] !== "string")) throw new ApiError(502, UNEXPECTED);
  }
  return value as T[];
}

/** Réponse de la route des liens internes ; toute forme inattendue donne une erreur 502. */
export function parseInternalLinks(raw: unknown): InternalLinksResponse {
  if (!isRecord(raw)) throw new ApiError(502, UNEXPECTED);
  if (raw.status !== "ok" && raw.status !== "no_audit") throw new ApiError(502, UNEXPECTED);
  if (typeof raw.pageCount !== "number" || !Number.isFinite(raw.pageCount)) throw new ApiError(502, UNEXPECTED);
  if (raw.auditFinishedAt !== null && typeof raw.auditFinishedAt !== "string") throw new ApiError(502, UNEXPECTED);
  return {
    status: raw.status,
    auditFinishedAt: raw.auditFinishedAt,
    pageCount: raw.pageCount,
    truncated: raw.truncated === true,
    outgoing: objectList(raw.outgoing, ["url", "title", "anchor", "passage"]),
    incoming: objectList(raw.incoming, ["url", "title", "anchor", "reason"]),
    knownUrls: stringList(raw.knownUrls),
    alreadyLinkedUrls: stringList(raw.alreadyLinkedUrls),
  };
}

/**
 * Erreur HTTP d'une réponse déjà reçue : message `{ error }` du serveur, sinon « Erreur 500 ». Le code métier (`code`) et le
 * corps JSON sont conservés, comme dans le client d'API commun (par exemple le devis à jour d'un 409 `cost_changed`).
 */
export async function errorFromResponse(res: Response): Promise<ApiError> {
  let message = `Erreur ${res.status}`;
  let code: string | undefined;
  let body: Record<string, unknown> | undefined;
  try {
    const parsed = (await res.json()) as unknown;
    if (isRecord(parsed)) {
      body = parsed;
      if (typeof parsed.error === "string" && parsed.error.trim()) message = parsed.error;
      if (typeof parsed.code === "string") code = parsed.code;
    }
  } catch {
    /* réponse non JSON */
  }
  return new ApiError(res.status, message, code, body);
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

/** Erreur d'un appel réseau : `ApiError` et annulations restent telles quelles, une panne de connexion devient une `ApiError` française. */
function toApiError(error: unknown): unknown {
  if (error instanceof ApiError || isAbort(error)) return error;
  if (error instanceof SyntaxError) return new ApiError(502, UNEXPECTED);
  if (error instanceof TypeError) return new ApiError(0, NETWORK_ERROR_MESSAGE);
  return error;
}

/** Appel JSON du client d'API commun, avec les erreurs réseau converties. */
async function call<T>(url: string, init?: Parameters<typeof api>[1]): Promise<T> {
  try {
    return await api<T>(url, init);
  } catch (error) {
    throw toApiError(error);
  }
}

/** Session expirée : retour à la connexion, puis retour ici (même comportement que le client d'API commun). */
function redirectIfUnauthorized(res: Response): void {
  if (res.status === 401 && typeof window !== "undefined" && !window.location.pathname.startsWith("/login")) {
    hardNavigate(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
  }
}

/** `fetch` direct (flux, export, suppression) avec la redirection sur 401 et les erreurs réseau converties. */
async function rawFetch(url: string, init: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, { cache: "no-store", ...init });
  } catch (error) {
    throw toApiError(error);
  }
  redirectIfUnauthorized(res);
  return res;
}

export function createRemoteWritingApi(siteId: string): WritingApi {
  const base = `/api/seo/${encodeURIComponent(siteId)}/redaction`;
  const documentUrl = (id: string) => `${base}/documents/${encodeURIComponent(id)}`;
  const versionUrl = (id: string, versionId: string) => `${documentUrl(id)}/versions/${encodeURIComponent(versionId)}`;

  /**
   * Flux POST : l'erreur HTTP (402 plafond, 503 IA non configurée, 409…) est levée avant le premier fragment ;
   * celle d'un événement `error` est levée par `readTextStream` ; l'annulation termine sans erreur.
   */
  async function* postStream(url: string, body: unknown, signal?: AbortSignal, options?: SelectionStreamOptions): AsyncIterable<string> {
    let res: Response;
    try {
      res = await rawFetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify(body ?? {}),
        signal,
      });
    } catch (error) {
      if (signal?.aborted || isAbort(error)) return;
      throw error;
    }
    if (!res.ok) throw await errorFromResponse(res);
    yield* readTextStream(res, signal, options);
  }

  return {
    demo: false,

    async getProfile() {
      return parseProfile(await call<unknown>(`${base}/fiche-site`));
    },
    async saveProfile(profile) {
      return parseProfile(await call<unknown>(`${base}/fiche-site`, { method: "PUT", body: profile }));
    },

    async listDocuments() {
      return unwrapList<WritingDocumentSummary>(await call<unknown>(`${base}/documents`), "documents");
    },
    async createDocument(request) {
      return unwrapObject<WritingDocumentDto>(await call<unknown>(`${base}/documents`, { method: "POST", body: request }), "document");
    },
    async getDocument(documentId) {
      return unwrapObject<WritingDocumentDto>(await call<unknown>(documentUrl(documentId)), "document");
    },
    async updateDocument(documentId, request) {
      return unwrapObject<WritingDocumentDto>(await call<unknown>(documentUrl(documentId), { method: "PATCH", body: request }), "document");
    },
    async deleteDocument(documentId) {
      // Le serveur répond `{ ok }` ; un 200 ou un 204 à corps vide est accepté aussi.
      const res = await rawFetch(documentUrl(documentId), { method: "DELETE" });
      if (!res.ok) throw await errorFromResponse(res);
    },

    async listVersions(documentId) {
      return unwrapList<WritingVersionSummary>(await call<unknown>(`${documentUrl(documentId)}/versions`), "versions");
    },
    async saveVersion(documentId, request) {
      // Le serveur renvoie le document et la version SANS contenu : le contenu enregistré est celui de la requête.
      const raw = await call<unknown>(`${documentUrl(documentId)}/versions`, { method: "POST", body: request });
      const summary = unwrapObject<WritingVersionSummary>(raw, "version");
      const version: WritingVersionDto = {
        id: summary.id,
        documentId: summary.documentId,
        kind: summary.kind,
        label: summary.label,
        title: summary.title,
        content: request.content,
        createdAt: summary.createdAt,
      };
      return version;
    },
    async getVersion(documentId, versionId) {
      return unwrapObject<WritingVersionDto>(await call<unknown>(versionUrl(documentId, versionId)), "version");
    },
    async restoreVersion(documentId, versionId) {
      return unwrapObject<WritingDocumentDto>(await call<unknown>(`${versionUrl(documentId, versionId)}/restaurer`, { method: "POST" }), "document");
    },

    async quoteBrief(documentId, signal) {
      const quote = parseBriefQuote(await call<unknown>(`${documentUrl(documentId)}/brief/devis`, { signal }));
      if (!quote) throw new ApiError(502, UNEXPECTED);
      return quote;
    },
    async buildBrief(documentId, request, signal) {
      // La route construit le brief du mot-clé du document : pas de mot-clé à part. `maxCostUsd` : total du devis confirmé.
      const body = request?.maxCostUsd !== undefined ? { maxCostUsd: request.maxCostUsd } : {};
      return parseBrief(await call<unknown>(`${documentUrl(documentId)}/brief`, { method: "POST", body, signal }));
    },

    async quoteArticle(documentId, signal) {
      const quote = parseGenerationQuote(await call<unknown>(`${documentUrl(documentId)}/generer`, { signal }));
      if (!quote) throw new ApiError(502, UNEXPECTED);
      return quote;
    },
    generateArticle(documentId, signal, request) {
      const body = request?.maxCostUsd !== undefined ? { maxCostUsd: request.maxCostUsd } : {};
      return postStream(`${documentUrl(documentId)}/generer`, body, signal);
    },
    runSelectionCommand(documentId, request, signal, options) {
      return postStream(`${documentUrl(documentId)}/commande`, request, signal, options);
    },

    async proposeTitles(_documentId, request, signal) {
      // La route des titres est propre au site : le document n'intervient pas, tout est dans la requête.
      return parseProposals(await call<unknown>(`${base}/titres`, { method: "POST", body: request, signal }));
    },
    async optimizePage(request, signal) {
      const raw = await call<unknown>(`${base}/optimiser`, { method: "POST", body: request, signal });
      const document = unwrapObject<WritingDocumentDto>(isRecord(raw) ? raw.document : null);
      const suggestions = isRecord(raw) && Array.isArray(raw.suggestions) ? (raw.suggestions as PageSuggestion[]) : null;
      if (!suggestions) throw new ApiError(502, UNEXPECTED);
      const result: PageOptimizationResult = { document, suggestions };
      return result;
    },

    async getInternalLinks(documentId, request, signal) {
      // Aucune écriture : un POST pour pouvoir envoyer le texte courant de l'éditeur (jusqu'à 2 Mio).
      return parseInternalLinks(await call<unknown>(`${documentUrl(documentId)}/liens-internes`, { method: "POST", body: request, signal }));
    },

    async exportDocument(documentId, format: ExportFormat): Promise<WritingExportFile> {
      const res = await rawFetch(`${documentUrl(documentId)}/export?format=${encodeURIComponent(format)}`, {});
      if (!res.ok) throw await errorFromResponse(res);
      const blob = await res.blob();
      const fileName = fileNameFromDisposition(res.headers.get("content-disposition")) ?? `document.${format}`;
      return { blob, fileName };
    },

    async getOriginality(documentId) {
      return parseOriginalityOverview(await call<unknown>(`${documentUrl(documentId)}/originalite`));
    },
    async quoteOriginality(documentId, opts) {
      const query = opts?.withParaphrase ? "?paraphrase=1" : "";
      return parseOriginalityQuote(await call<unknown>(`${documentUrl(documentId)}/originalite/devis${query}`));
    },
    async runOriginality(documentId, request, signal) {
      return parseOriginalityRun(await call<unknown>(`${documentUrl(documentId)}/originalite`, { method: "POST", body: request, signal }));
    },
    async quoteRewrite(documentId, input, signal) {
      return parseRewriteQuote(await call<unknown>(`${documentUrl(documentId)}/originalite/reecriture/devis`, { method: "POST", body: input, signal }));
    },
    async runRewrite(documentId, input, signal) {
      return parseRewriteResult(await call<unknown>(`${documentUrl(documentId)}/originalite/reecriture`, { method: "POST", body: input, signal }));
    },
  };
}
