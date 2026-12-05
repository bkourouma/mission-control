/**
 * Construction des lignes des trois exports CSV de l'audit (fonctions pures, sans accès à la base : seuls des TYPES
 * sont importés des modules de lecture). Les routes lisent, ces fonctions mettent en forme.
 */
import { getPageField } from "@/lib/seo/audit/types-filter";
import { AUDIT_REPORT_LABELS, AUDIT_SEVERITY_LABELS } from "@/lib/seo/audit/types";
import type { IssuePageRow, IssueSummary } from "@/lib/seo/audit/score-issues";
import type { CellValue } from "./csv";

/** Plafond de sécurité d'un export (lignes de données) et taille des pages de lecture. */
export const MAX_EXPORT_ROWS = 50_000;
export const EXPORT_PAGE_SIZE = 200;

/** Dernière ligne ajoutée quand le plafond coupe l'export. */
export const TRUNCATION_NOTICE = "Export tronqué : seules les 50 000 premières lignes figurent dans ce fichier. Affinez le filtre pour obtenir le reste.";

/** Ligne de mention de troncature : une cellule de texte, en première colonne. */
export const truncationRow = (): CellValue[] => [TRUNCATION_NOTICE];

// --- Problèmes ---------------------------------------------------------------------------------------------------

export const PROBLEMS_HEADERS = ["Contrôle", "Identifiant", "Rapport", "Niveau", "Portée", "Pages concernées", "Occurrences", "Nouveaux", "Impressions concernées", "Clics concernés"] as const;

export function problemsToRows(issues: readonly IssueSummary[]): CellValue[][] {
  return issues.map((i) => [
    i.isCustom && i.name ? i.name : i.label, // nom du contrôle personnalisé, libellé du catalogue sinon
    i.checkId,
    i.report ? AUDIT_REPORT_LABELS[i.report] : "Personnalisé",
    AUDIT_SEVERITY_LABELS[i.severity],
    i.scope === "site" ? "Site entier" : "Pages",
    i.scope === "site" ? null : i.pageCount,
    i.count,
    i.newCount, // nul sans audit précédent : cellule vide
    i.impressions, // nul sans données Search Console ou pour un contrôle de site : cellule vide
    i.clicks,
  ]);
}

// --- Pages d'un contrôle -----------------------------------------------------------------------------------------

export const CHECK_PAGES_HEADERS = ["URL", "Code HTTP", "Titre", "Niveau", "Détail"] as const;
const DETAIL_MAX_CHARS = 300;

function plainValue(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  try {
    return JSON.stringify(v) ?? "";
  } catch {
    return "";
  }
}

/** Détail d'un problème en texte court : « clé : valeur ; clé : valeur », coupé à 300 caractères. */
export function detailText(detail: Record<string, unknown> | null): string {
  if (!detail) return "";
  const text = Object.entries(detail)
    .map(([k, v]) => `${k} : ${plainValue(v)}`)
    .join(" ; ");
  return text.length > DETAIL_MAX_CHARS ? `${text.slice(0, DETAIL_MAX_CHARS - 1)}…` : text;
}

export function issuePagesToRows(rows: readonly IssuePageRow[]): CellValue[][] {
  return rows.map((r) => [r.url ?? "Site entier", r.statusCode, r.title, AUDIT_SEVERITY_LABELS[r.severity], detailText(r.detail)]);
}

// --- Pages filtrées de l'explorateur -----------------------------------------------------------------------------

/** En-têtes en libellés français ; une clé inconnue garde sa clé (ne devrait pas arriver : la requête la refuse). */
export const GSC_PAGE_HEADERS = ["Impressions (28 j)", "Clics (28 j)"] as const;

/** `withGsc` : ajoute les colonnes Search Console (à n'utiliser que si le site a des données). */
export function pageHeaders(columns: readonly string[], withGsc = false): string[] {
  const headers = columns.map((key) => getPageField(key)?.label ?? key);
  return withGsc ? [...headers, ...GSC_PAGE_HEADERS] : headers;
}

function listItem(item: unknown): string {
  if (typeof item === "string") return item;
  if (item !== null && typeof item === "object") {
    const o = item as Record<string, unknown>;
    if (typeof o.url === "string" && typeof o.status === "number") return `${o.status} ${o.url}`; // redirection
    if (typeof o.url === "string" && typeof o.lang === "string") return `${o.lang} : ${o.url}`; // hreflang
  }
  return plainValue(item);
}

/** Valeur lisible : listes jointes par « | », booléens oui/non, dates en ISO, nul vide. */
export function pageValueToCell(value: unknown): CellValue {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value ? "oui" : "non";
  if (typeof value === "string") return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(listItem).join(" | ");
  return plainValue(value);
}

/** Une ligne par page ; avec `withGsc`, deux cellules en plus (gscImpressions et gscClicks de la ligne, vides si nulles). */
export function pagesToRows(columns: readonly string[], rows: readonly Record<string, unknown>[], withGsc = false): CellValue[][] {
  return rows.map((r) => {
    const cells = columns.map((c) => pageValueToCell(r[c]));
    return withGsc ? [...cells, pageValueToCell(r.gscImpressions), pageValueToCell(r.gscClicks)] : cells;
  });
}

// --- Lecture paginée avec plafond --------------------------------------------------------------------------------

export type CollectedRows<R> = { rows: R[]; truncated: boolean; total: number };

/**
 * Parcourt toutes les pages de résultats (200 par appel) jusqu'au total annoncé, avec un plafond de sécurité.
 * `truncated` : le total dépasse le plafond (les lignes en trop sont ignorées). Arrêt aussi sur une page vide.
 */
export async function collectPaged<R>(
  fetchPage: (page: number, pageSize: number) => Promise<{ rows: R[]; total: number }>,
  opts: { maxRows?: number; pageSize?: number } = {},
): Promise<CollectedRows<R>> {
  const maxRows = opts.maxRows ?? MAX_EXPORT_ROWS;
  const pageSize = opts.pageSize ?? EXPORT_PAGE_SIZE;
  const rows: R[] = [];
  let total = 0;
  const maxCalls = Math.ceil(maxRows / pageSize) + 1;
  for (let page = 1; page <= maxCalls; page++) {
    const res = await fetchPage(page, pageSize);
    total = res.total;
    if (res.rows.length === 0) break;
    for (const r of res.rows) {
      if (rows.length >= maxRows) break;
      rows.push(r);
    }
    if (rows.length >= maxRows || rows.length >= total) break;
  }
  return { rows, truncated: total > maxRows, total };
}
