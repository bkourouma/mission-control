/**
 * Liste des documents de rédaction : logique pure (filtres, tri, libellés, dates, validation du formulaire de création).
 * Aucun accès réseau ni DOM : tout est testé dans `documents-logic.test.ts`.
 */
import {
  WRITING_DOC_STATUS_LABELS,
  WRITING_DOC_TYPE_LABELS,
  createDocumentSchema,
  type CreateDocumentRequest,
  type WritingDocStatus,
  type WritingDocType,
  type WritingDocumentSummary,
} from "@/lib/seo/writing/types";

/* -------------------------------------------------------------------------- */
/* Filtres et tri                                                              */
/* -------------------------------------------------------------------------- */

export type TypeFilter = WritingDocType | "all";
export type StatusFilter = WritingDocStatus | "all";
export type DocumentSortKey = "recent" | "oldest" | "title" | "words";

export interface DocumentFilters {
  query: string;
  type: TypeFilter;
  status: StatusFilter;
}

export const EMPTY_DOCUMENT_FILTERS: DocumentFilters = { query: "", type: "all", status: "all" };

export const DOCUMENT_SORT_OPTIONS: readonly { value: DocumentSortKey; label: string }[] = [
  { value: "recent", label: "Modifiés récemment" },
  { value: "oldest", label: "Modifiés il y a longtemps" },
  { value: "title", label: "Titre (A à Z)" },
  { value: "words", label: "Nombre de mots (décroissant)" },
];

/** Minuscules sans accents ni espaces superflus, pour comparer des saisies. */
export function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Titre à afficher : le titre saisi, sinon le mot-clé. */
export function documentDisplayTitle(doc: Pick<WritingDocumentSummary, "title" | "keyword">): string {
  return doc.title.trim() || doc.keyword.trim() || "Sans titre";
}

export function filterDocuments(docs: readonly WritingDocumentSummary[], filters: DocumentFilters): WritingDocumentSummary[] {
  const query = normalizeText(filters.query);
  return docs.filter((doc) => {
    if (filters.type !== "all" && doc.type !== filters.type) return false;
    if (filters.status !== "all" && doc.status !== filters.status) return false;
    if (!query) return true;
    return normalizeText(`${doc.title} ${doc.keyword}`).includes(query);
  });
}

function time(iso: string): number {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : t;
}

/** Tri sans modifier la liste reçue ; à égalité, le plus récent d'abord. */
export function sortDocuments(docs: readonly WritingDocumentSummary[], sort: DocumentSortKey = "recent"): WritingDocumentSummary[] {
  const byRecent = (a: WritingDocumentSummary, b: WritingDocumentSummary) => time(b.updatedAt) - time(a.updatedAt);
  const copy = [...docs];
  switch (sort) {
    case "oldest":
      return copy.sort((a, b) => -byRecent(a, b));
    case "title":
      return copy.sort((a, b) => documentDisplayTitle(a).localeCompare(documentDisplayTitle(b), "fr", { sensitivity: "base" }) || byRecent(a, b));
    case "words":
      return copy.sort((a, b) => b.wordCount - a.wordCount || byRecent(a, b));
    default:
      return copy.sort(byRecent);
  }
}

export function hasActiveFilters(filters: DocumentFilters): boolean {
  return filters.query.trim() !== "" || filters.type !== "all" || filters.status !== "all";
}

/* -------------------------------------------------------------------------- */
/* Libellés                                                                    */
/* -------------------------------------------------------------------------- */

export type StatusTone = "neutral" | "info" | "warning" | "ok";

export interface StatusBadgeInfo {
  label: string;
  tone: StatusTone;
  /** Symbole placé devant le libellé : la couleur n'est jamais seule. */
  symbol: string;
  /** Classes de jetons du thème. */
  className: string;
}

const STATUS_BADGES: Record<WritingDocStatus, { tone: StatusTone; symbol: string; className: string }> = {
  GENERATING: { tone: "info", symbol: "…", className: "border-info/40 bg-info/10 text-info" },
  DRAFT: { tone: "neutral", symbol: "○", className: "border-border bg-muted text-muted-foreground" },
  IN_REVIEW: { tone: "warning", symbol: "◐", className: "border-amber-500/40 bg-amber-500/10 text-amber-500" },
  VALIDATED: { tone: "ok", symbol: "✓", className: "border-ok/40 bg-ok/10 text-ok" },
};

export function statusBadge(status: WritingDocStatus): StatusBadgeInfo {
  const known = STATUS_BADGES[status] ?? STATUS_BADGES.DRAFT;
  return { label: WRITING_DOC_STATUS_LABELS[status] ?? WRITING_DOC_STATUS_LABELS.DRAFT, ...known };
}

export function typeLabel(type: WritingDocType): string {
  return WRITING_DOC_TYPE_LABELS[type] ?? WRITING_DOC_TYPE_LABELS.OTHER;
}

/** « 1 250 mots », « 1 mot », « 0 mot ». */
export function wordCountText(count: number): string {
  const n = Number.isFinite(count) && count > 0 ? Math.round(count) : 0;
  const formatted = new Intl.NumberFormat("fr-FR").format(n);
  return `${formatted} ${n > 1 ? "mots" : "mot"}`;
}

const LONG_DATE = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });

/** Date longue : « 22 octobre 2026 » (lue en UTC, sans décalage de fuseau). « — » si invalide. */
export function formatLongDateTime(iso: string): string {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? "—" : LONG_DATE.format(new Date(t));
}

/**
 * Date relative : « Modifié à l'instant », « Modifié il y a 2 h », « Modifié hier », « Modifié il y a 3 j ».
 * Au-delà de 30 jours : « Modifié le 22 octobre 2026 ». `now` est injectable pour les tests.
 */
export function modifiedText(iso: string, now: Date = new Date()): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "Modifié à une date inconnue";
  const diffMs = now.getTime() - t;
  if (diffMs < 60_000) return "Modifié à l'instant";
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 60) return `Modifié il y a ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Modifié il y a ${hours} h`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "Modifié hier";
  if (days <= 30) return `Modifié il y a ${days} j`;
  return `Modifié le ${formatLongDateTime(iso)}`;
}

/** Origine du document : adresse de la page, ou rédaction à partir d'un mot-clé. */
export function sourceText(doc: Pick<WritingDocumentSummary, "type" | "sourceUrl">): string {
  if (doc.sourceUrl) return doc.sourceUrl;
  return doc.type === "OPTIMIZED_PAGE" ? "Page existante" : "Mot-clé";
}

/** Mention d'un document dont le site a été supprimé ; `null` si le site existe encore. */
export function deletedSiteNotice(doc: Pick<WritingDocumentSummary, "siteId" | "siteDomain">): string | null {
  return doc.siteId === null ? `Site supprimé : ${doc.siteDomain}` : null;
}

export function documentHref(siteId: string, documentId: string): string {
  return `/seo/${encodeURIComponent(siteId)}/redaction/${encodeURIComponent(documentId)}`;
}

/* -------------------------------------------------------------------------- */
/* Formulaire de création                                                      */
/* -------------------------------------------------------------------------- */

export interface CreateFormValues {
  keyword: string;
  title: string;
  type: WritingDocType;
  sourceUrl: string;
  languageCode: string;
}

export const EMPTY_CREATE_FORM: CreateFormValues = { keyword: "", title: "", type: "ARTICLE", sourceUrl: "", languageCode: "fr" };

export type CreateFormField = keyof CreateFormValues;
export type CreateFormErrors = Partial<Record<CreateFormField, string>>;

export type CreateFormResult = { ok: true; request: CreateDocumentRequest } | { ok: false; errors: CreateFormErrors };

/** L'adresse source n'a de sens que pour une page à optimiser. */
export function showsSourceUrl(type: WritingDocType): boolean {
  return type === "OPTIMIZED_PAGE";
}

export function validateCreateForm(values: CreateFormValues): CreateFormResult {
  const candidate = {
    keyword: values.keyword,
    title: values.title,
    type: values.type,
    sourceUrl: showsSourceUrl(values.type) ? values.sourceUrl : undefined,
    languageCode: values.languageCode,
  };
  const parsed = createDocumentSchema.safeParse(candidate);
  if (parsed.success) return { ok: true, request: parsed.data };
  const errors: CreateFormErrors = {};
  for (const issue of parsed.error.issues) {
    const field = issue.path[0];
    if (typeof field === "string" && field in EMPTY_CREATE_FORM && !errors[field as CreateFormField]) {
      errors[field as CreateFormField] = issue.message;
    }
  }
  return { ok: false, errors };
}
