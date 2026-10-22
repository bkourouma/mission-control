/**
 * Logique PURE du tableau de données : tri, filtre, pagination, export CSV.
 * Aucun import de React : testable seule, utilisable côté serveur comme côté navigateur.
 */

export type CellValue = string | number | null;

/** Le minimum que la logique exige d'une colonne (`DataColumn` du composant la satisfait). */
export interface LogicColumn<T> {
  key: string;
  header: string;
  accessor: (row: T) => CellValue;
  /** Valeur exportée en CSV (défaut : `accessor`). */
  csv?: (row: T) => CellValue;
}

export type SortDirection = "asc" | "desc";
export interface SortState {
  key: string;
  direction: SortDirection;
}

// ── Tri ──────────────────────────────────────────────────────

const isEmpty = (v: CellValue | undefined): v is null | undefined =>
  v === null || v === undefined || (typeof v === "number" && Number.isNaN(v));

const collator = new Intl.Collator("fr", { sensitivity: "base", numeric: false });

/** Compare deux valeurs non vides, en ordre croissant : nombres entre eux, textes en collation française, nombres avant textes. */
function compareValues(a: string | number, b: string | number): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "number") return -1;
  if (typeof b === "number") return 1;
  return collator.compare(a, b) || a.localeCompare(b, "fr");
}

/**
 * Trie sans modifier le tableau d'origine. Les valeurs nulles (null, undefined, NaN) passent TOUJOURS en dernier,
 * quel que soit le sens. Le tri est stable (à valeur égale, l'ordre d'origine est conservé, même en descendant).
 * Une clé de colonne inconnue ou l'absence de tri renvoie une copie dans l'ordre d'origine.
 */
export function sortRows<T>(rows: readonly T[], columns: readonly LogicColumn<T>[], sort: SortState | null | undefined): T[] {
  const column = sort ? columns.find((c) => c.key === sort.key) : undefined;
  if (!sort || !column) return [...rows];
  const sign = sort.direction === "desc" ? -1 : 1;
  return rows
    .map((row, index) => ({ row, index, value: column.accessor(row) }))
    .sort((x, y) => {
      const xe = isEmpty(x.value);
      const ye = isEmpty(y.value);
      if (xe || ye) return xe && ye ? x.index - y.index : xe ? 1 : -1;
      return sign * compareValues(x.value as string | number, y.value as string | number) || x.index - y.index;
    })
    .map((entry) => entry.row);
}

// ── Filtre ───────────────────────────────────────────────────

/** Minuscules et sans accents : « Énergie » et « energie » sont équivalents. */
export function normalizeText(value: string): string {
  return value.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();
}

/**
 * Filtre texte insensible à la casse et aux accents. Chaque mot de la recherche doit se retrouver dans au moins une
 * des colonnes cherchées (`keys`, défaut : toutes les colonnes). Recherche vide → toutes les lignes.
 */
export function filterRows<T>(rows: readonly T[], columns: readonly LogicColumn<T>[], query: string, keys?: readonly string[]): T[] {
  const terms = normalizeText(query).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [...rows];
  const searched = keys ? columns.filter((c) => keys.includes(c.key)) : columns;
  return rows.filter((row) => {
    const haystack = searched.map((c) => normalizeText(String(c.accessor(row) ?? ""))).join("\n");
    return terms.every((t) => haystack.includes(t));
  });
}

// ── Pagination ───────────────────────────────────────────────

export interface PageInfo {
  /** Page effective (à partir de 1), ramenée dans les bornes. */
  page: number;
  pageSize: number;
  /** Au moins 1, même sans ligne. */
  pageCount: number;
  total: number;
  /** Indices de découpe : `rows.slice(start, end)`. */
  start: number;
  end: number;
}

/** Calcule la page demandée ; une page hors bornes est ramenée à la plus proche, une taille invalide à 25. */
export function paginate(total: number, page: number, pageSize: number): PageInfo {
  const size = Number.isFinite(pageSize) && pageSize >= 1 ? Math.floor(pageSize) : 25;
  const count = Math.max(1, Math.ceil(Math.max(0, total) / size));
  const requested = Number.isFinite(page) ? Math.floor(page) : 1;
  const current = Math.min(Math.max(1, requested), count);
  const start = Math.min((current - 1) * size, Math.max(0, total));
  const end = Math.min(start + size, Math.max(0, total));
  return { page: current, pageSize: size, pageCount: count, total: Math.max(0, total), start, end };
}

// ── Export CSV ───────────────────────────────────────────────

/** Marque d'ordre des octets UTF-8 : sans elle, Excel lit mal les accents. Ajoutée par `csvBlob`, pas par `toCsv`. */
export const CSV_BOM = "\uFEFF";
const CSV_SEPARATOR = ";";
const CSV_EOL = "\r\n";

/**
 * Une cellule texte qui commence (après d'éventuels espaces) par = + - @ (ou tabulation / retour chariot) serait interprétée comme une formule
 * par Excel : on la neutralise avec une apostrophe en tête.
 */
export function neutralizeFormula(text: string): string {
  return /^\s*[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

/** Une cellule : nombre → virgule décimale (Excel français), texte → neutralisé puis entre guillemets si besoin. */
export function csvCell(value: CellValue | undefined): string {
  if (isEmpty(value)) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value).replace(".", ",") : "";
  const text = neutralizeFormula(value);
  return /[;"\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** CSV complet : séparateur « ; », fin de ligne CRLF, en-têtes = libellés des colonnes. Sans BOM (voir `csvBlob`). */
export function toCsv<T>(columns: readonly LogicColumn<T>[], rows: readonly T[]): string {
  const header = columns.map((c) => csvCell(c.header)).join(CSV_SEPARATOR);
  const lines = rows.map((row) => columns.map((c) => csvCell((c.csv ?? c.accessor)(row))).join(CSV_SEPARATOR));
  return [header, ...lines].join(CSV_EOL) + CSV_EOL;
}

/** Contenu prêt à télécharger : BOM UTF-8 en tête. */
export function csvBlob(csv: string): Blob {
  return new Blob([CSV_BOM, csv], { type: "text/csv;charset=utf-8" });
}
