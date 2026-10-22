import { AUDIT_PAGE_FIELDS, getPageField, type AuditPageField } from "@/lib/seo/audit/types-filter";
import type { AuditPageData } from "@/lib/seo/audit/types";

/** Logique pure du sélecteur de colonnes et de l'affichage des cellules de l'explorateur de pages. */

export type ExplorerColumnKey = keyof AuditPageData;

export const MAX_EXPLORER_COLUMNS = 12;

/** Colonne toujours présente (identifie la page). */
export const REQUIRED_COLUMN: ExplorerColumnKey = "url";

export const DEFAULT_EXPLORER_COLUMNS: readonly ExplorerColumnKey[] = [
  "url",
  "statusCode",
  "depth",
  "responseMs",
  "title",
  "h1",
  "indexable",
  "inlinks",
  "wordCount",
];

/** Colonnes proposées au choix : tous les champs filtrables. */
export const COLUMN_FIELDS: readonly AuditPageField[] = AUDIT_PAGE_FIELDS;

export function columnLabel(key: ExplorerColumnKey): string {
  return getPageField(key)?.label ?? key;
}

/** Vrai si les deux listes contiennent les mêmes clés dans le même ordre. */
export function columnsEqual(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((k, i) => k === b[i]);
}

/**
 * Nettoie une liste de colonnes (tableau ou texte « a,b,c ») : ignore les clés inconnues, dédoublonne,
 * garantit la présence de `url` (en tête si elle manquait) et limite à 12 colonnes.
 */
export function normalizeColumns(raw: unknown): ExplorerColumnKey[] {
  const liste: unknown[] = typeof raw === "string" ? raw.split(",") : Array.isArray(raw) ? raw : [];
  const vues = new Set<string>();
  const cols: ExplorerColumnKey[] = [];
  for (const item of liste) {
    if (typeof item !== "string") continue;
    const k = item.trim();
    if (!getPageField(k) || vues.has(k)) continue;
    vues.add(k);
    cols.push(k as ExplorerColumnKey);
  }
  if (!vues.has(REQUIRED_COLUMN)) cols.unshift(REQUIRED_COLUMN);
  return cols.slice(0, MAX_EXPLORER_COLUMNS);
}

/** Ajoute la colonne si absente (sans dépasser 12), la retire sinon (jamais `url`). */
export function toggleColumn(columns: readonly ExplorerColumnKey[], key: ExplorerColumnKey): ExplorerColumnKey[] {
  const cols = normalizeColumns(columns);
  if (!getPageField(key)) return cols;
  if (cols.includes(key)) return key === REQUIRED_COLUMN ? cols : cols.filter((k) => k !== key);
  return cols.length >= MAX_EXPLORER_COLUMNS ? cols : [...cols, key];
}

/** Décale une colonne de `delta` rangs (-1 = vers la gauche) ; sans effet aux extrémités. */
export function moveColumn(columns: readonly ExplorerColumnKey[], key: ExplorerColumnKey, delta: number): ExplorerColumnKey[] {
  const cols = columns.slice();
  const i = cols.indexOf(key);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= cols.length) return cols;
  [cols[i], cols[j]] = [cols[j], cols[i]];
  return cols;
}

export type ColumnAlign = "left" | "right" | "center";

/** Alignement d'une colonne : nombres à droite, booléens au centre, le reste à gauche. */
export function columnAlign(key: ExplorerColumnKey): ColumnAlign {
  const type = getPageField(key)?.type;
  if (type === "number") return "right";
  if (type === "boolean") return "center";
  return "left";
}

export const EMPTY_CELL = "—";

const BYTES_COLUMNS: readonly string[] = ["htmlBytes", "cssBytes", "jsBytes", "imageBytes"];
const MAX_CELL_TEXT = 120;
const NBSP = " ";

function groupThousands(entier: string): string {
  return entier.replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
}

/** Nombre à la française (virgule décimale, espace insécable entre les milliers), `decimals` décimales au plus. */
export function formatNumber(n: number, decimals = 0): string {
  if (!Number.isFinite(n)) return EMPTY_CELL;
  const negatif = n < 0;
  const [ent, dec] = Math.abs(n).toFixed(decimals).split(".");
  const dec2 = dec?.replace(/0+$/, "");
  return `${negatif ? "-" : ""}${groupThousands(ent)}${dec2 ? `,${dec2}` : ""}`;
}

/** Octets en o, Ko ou Mo (base 1024). */
export function formatBytes(octets: number): string {
  if (!Number.isFinite(octets)) return EMPTY_CELL;
  if (octets < 1024) return `${formatNumber(octets)}${NBSP}o`;
  if (octets < 1024 * 1024) return `${formatNumber(octets / 1024, 1)}${NBSP}Ko`;
  return `${formatNumber(octets / (1024 * 1024), 1)}${NBSP}Mo`;
}

function shortText(s: string): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > MAX_CELL_TEXT ? `${t.slice(0, MAX_CELL_TEXT - 1)}…` : t;
}

function listItem(key: string, item: unknown): string {
  if (typeof item === "string") return item;
  if (item && typeof item === "object") {
    const o = item as { lang?: unknown; url?: unknown; status?: unknown };
    if (key === "redirectChain" && typeof o.status === "number") return String(o.status);
    if (typeof o.lang === "string") return o.lang;
    if (typeof o.url === "string") return o.url;
  }
  return String(item);
}

/** Texte affiché dans une cellule de l'explorateur, selon la colonne et le type de la valeur. */
export function formatCell(key: ExplorerColumnKey, value: unknown): string {
  if (value === null || value === undefined || value === "") return EMPTY_CELL;
  if (typeof value === "boolean") return value ? "Oui" : "Non";
  if (Array.isArray(value)) {
    if (value.length === 0) return EMPTY_CELL;
    if (key === "redirectChain") return `${value.length} redirection${value.length > 1 ? "s" : ""} (${value.map((v) => listItem(key, v)).join(" → ")})`;
    const items = value.map((v) => listItem(key, v));
    const tete = items.slice(0, 3).join(", ");
    return items.length > 3 ? `${tete} +${items.length - 3}` : tete;
  }
  if (typeof value === "number") {
    if (BYTES_COLUMNS.includes(key)) return formatBytes(value);
    if (key === "responseMs") return `${formatNumber(Math.round(value))}${NBSP}ms`;
    if (key === "statusCode") return String(Math.trunc(value));
    return formatNumber(value, Number.isInteger(value) ? 0 : 2);
  }
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return shortText(String(value));
}
