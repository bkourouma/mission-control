/**
 * Logique pure de l'écran « Données structurées » : adresses d'API, filtres, pagination, état d'affichage.
 * Aucun accès au réseau ni au DOM (testée sous Vitest, environnement node).
 */
import { SCHEMA_SYNTAXES, type SchemaSyntax, type StructuredSeverity } from "@/lib/seo/audit/structured-types";
import { STRUCTURED_OLD_AUDIT_MESSAGE, STRUCTURED_PAGE_MAX, STRUCTURED_TYPE_MAX } from "./structured-logic";

export const STRUCTURED_SCREEN_PAGE_SIZE = 25;

export type StructuredFilters = {
  type: string | null;
  severity: StructuredSeverity | null;
  syntax: SchemaSyntax | null;
  /** Texte saisi (sous-chaîne d'adresse de page). */
  search: string;
  pageNumber: number;
};

export const EMPTY_FILTERS: StructuredFilters = { type: null, severity: null, syntax: null, search: "", pageNumber: 1 };

/** Réponse de l'API de synthèse (racine). */
export type StructuredOverviewResponse = {
  audit: string | null;
  hasDetail: boolean;
  message?: string;
  pagesWithData: number;
  pagesWithoutData: number;
  errors: number;
  warnings: number;
  types: { type: string; pages: number; errors: number; warnings: number }[];
};

export type StructuredIssuesResponse<Row> = { audit: string | null; total: number; page: number; pageSize: number; rows: Row[] };

export function structuredApiBase(siteId: string): string {
  return `/api/seo/${encodeURIComponent(siteId)}/audit/donnees-structurees`;
}

function withQuery(base: string, entries: [string, string | number | null | undefined][]): string {
  const p = new URLSearchParams();
  for (const [k, v] of entries) if (v !== null && v !== undefined && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `${base}?${s}` : base;
}

export function overviewUrl(siteId: string, audit: string | null): string {
  return withQuery(structuredApiBase(siteId), [["audit", audit]]);
}

function filterEntries(f: StructuredFilters): [string, string | null][] {
  const search = f.search.trim().slice(0, STRUCTURED_PAGE_MAX);
  return [
    ["type", f.type ? f.type.slice(0, STRUCTURED_TYPE_MAX) : null],
    ["gravite", f.severity],
    ["syntaxe", f.syntax],
    ["page", search || null],
  ];
}

export function issuesUrl(siteId: string, audit: string | null, f: StructuredFilters, pageSize = STRUCTURED_SCREEN_PAGE_SIZE): string {
  return withQuery(`${structuredApiBase(siteId)}/problemes`, [
    ["audit", audit],
    ...filterEntries(f),
    ["numero", Math.max(1, Math.trunc(f.pageNumber) || 1)],
    ["taille", pageSize],
  ]);
}

export function pageDetailUrl(siteId: string, audit: string | null, pageUrl: string): string {
  return withQuery(`${structuredApiBase(siteId)}/page`, [
    ["audit", audit],
    ["url", pageUrl],
  ]);
}

/** Export : mêmes filtres que le tableau, sans pagination. */
export function exportUrl(siteId: string, audit: string | null, f: StructuredFilters): string {
  return withQuery(`${structuredApiBase(siteId)}/export`, [["audit", audit], ...filterEntries(f)]);
}

// ───────────── Transitions de filtres ─────────────

export function setFilter<K extends "type" | "severity" | "syntax" | "search">(f: StructuredFilters, key: K, value: StructuredFilters[K]): StructuredFilters {
  if (f[key] === value) return f;
  return { ...f, [key]: value, pageNumber: 1 };
}

/** Clic sur une ligne du tableau « par type » : filtre sur ce type, un second clic retire le filtre. */
export function toggleTypeFilter(f: StructuredFilters, type: string): StructuredFilters {
  return setFilter(f, "type", f.type === type ? null : type);
}

export function setPageNumber(f: StructuredFilters, n: number, pageCount: number): StructuredFilters {
  const next = Math.min(Math.max(1, Math.trunc(n) || 1), Math.max(1, pageCount));
  return next === f.pageNumber ? f : { ...f, pageNumber: next };
}

export function hasActiveFilter(f: StructuredFilters): boolean {
  return Boolean(f.type || f.severity || f.syntax || f.search.trim());
}

export function pageCountOf(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(Math.max(0, total) / Math.max(1, pageSize)));
}

export function rangeText(total: number, pageNumber: number, pageSize: number): string {
  if (total <= 0) return "0 résultat";
  const start = (pageNumber - 1) * pageSize + 1;
  const end = Math.min(total, pageNumber * pageSize);
  return `${start}–${end} sur ${total}`;
}

/** Valeur lue depuis une liste déroulante : seules les valeurs connues sont acceptées. */
export function parseSeverity(v: string): StructuredSeverity | null {
  return v === "error" || v === "warning" ? v : null;
}
export function parseSyntax(v: string): SchemaSyntax | null {
  return (SCHEMA_SYNTAXES as readonly string[]).includes(v) ? (v as SchemaSyntax) : null;
}

// ───────────── État d'affichage ─────────────

export type StructuredViewState = { kind: "empty" } | { kind: "old"; message: string } | { kind: "ready" };

export function viewStateOf(o: Pick<StructuredOverviewResponse, "audit" | "hasDetail" | "message">): StructuredViewState {
  if (!o.audit) return { kind: "empty" };
  if (!o.hasDetail) return { kind: "old", message: o.message?.trim() || STRUCTURED_OLD_AUDIT_MESSAGE };
  return { kind: "ready" };
}

/** Types de la liste déroulante ; le type filtré reste proposé même s'il a disparu de la synthèse. */
export function typeOptions(types: readonly { type: string }[], selected: string | null): string[] {
  const list = types.map((t) => t.type);
  if (selected && !list.includes(selected)) list.push(selected);
  return list;
}

export const FALLBACK_ERROR = "Les données structurées n'ont pas pu être lues pour le moment. Réessayez dans un instant.";

export function errorMessage(e: unknown): string {
  return e instanceof Error && e.message.trim() ? e.message : FALLBACK_ERROR;
}
