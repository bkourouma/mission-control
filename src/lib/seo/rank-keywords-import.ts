/**
 * Import de mots-clés depuis un fichier CSV ou TXT lu dans le navigateur. PUR : le texte du fichier entre, un rapport
 * (lignes valides, lignes ignorées et raisons) sort ; rien n'est envoyé ici. L'écran affiche le rapport AVANT l'envoi.
 *
 * Formats acceptés :
 * - TXT : un mot-clé par ligne (une virgule fait partie du mot-clé) ;
 * - CSV : séparateur `;`, `,` ou tabulation détecté sur la première ligne, guillemets `"` (avec `""` pour un guillemet),
 *   BOM UTF-8 toléré, fins de ligne LF ou CRLF ;
 * - en-tête facultatif reconnu (mot-clé / requête / keyword, étiquettes / tags, page / url) ; sans en-tête, les colonnes
 *   sont dans l'ordre mot-clé, étiquettes, page.
 */

/** Plafond de mots-clés suivis par site (spec du chantier). */
export const MAX_KEYWORDS_PER_SITE = 500;
/** Longueur maximale d'un mot-clé normalisé. Au-delà, la ligne est ignorée (jamais tronquée en silence). */
export const MAX_QUERY_LENGTH = 120;
/** Étiquettes gardées par mot-clé et longueur maximale d'une étiquette. */
export const MAX_TAGS_PER_KEYWORD = 10;
export const MAX_TAG_LENGTH = 40;

export type ImportSkipReason = "empty" | "too-long" | "duplicate" | "already-tracked" | "invalid-page" | "over-cap";

export const IMPORT_SKIP_LABELS: Record<ImportSkipReason, string> = {
  empty: "mot-clé vide",
  "too-long": `plus de ${MAX_QUERY_LENGTH} caractères`,
  duplicate: "doublon dans le fichier",
  "already-tracked": "déjà suivi",
  "invalid-page": "page cible invalide",
  "over-cap": `plafond de ${MAX_KEYWORDS_PER_SITE} mots-clés atteint`,
};

export interface ImportRow {
  query: string;
  tags: string[];
  page: string | null;
}

export interface ImportSkipped {
  /** Numéro de ligne du fichier (à partir de 1). */
  line: number;
  /** Mot-clé tel que lu (normalisé si possible). */
  query: string;
  reason: ImportSkipReason;
}

export interface ImportReport {
  valid: ImportRow[];
  skipped: ImportSkipped[];
  delimiter: ";" | "," | "\t" | null;
  hasHeader: boolean;
  /** Nombre de mots-clés qui pourront encore être ajoutés après cet import. */
  remaining: number;
  /** Phrase de rapport : « 12 valides, 3 ignorés (2 doublons, 1 déjà suivi) ». */
  summary: string;
}

export interface ParseOptions {
  /** Nom du fichier : `.txt` force « un mot-clé par ligne ». */
  fileName?: string;
  /** « txt » force un mot-clé par ligne, « csv » détecte un séparateur ; « auto » (défaut) décide d'après le nom du fichier. */
  format?: "auto" | "csv" | "txt";
  /** Mots-clés déjà suivis dont on connaît le texte (comparés après normalisation). */
  existingQueries?: readonly string[];
  /** Nombre de mots-clés déjà suivis sur le site (compte pour le plafond, même si leur texte est inconnu). */
  trackedCount?: number;
  max?: number;
}

/** Minuscules, espaces repliés (y compris insécables), sans espace aux extrémités. */
export function normalizeQuery(raw: string): string {
  return raw.replace(/[\s  ]+/g, " ").trim().toLowerCase();
}

/** Étiquettes : minuscules, sans doublon ni vide, longueur bornée. */
export function normalizeTags(raw: string | readonly string[]): string[] {
  const parts = typeof raw === "string" ? raw.split(/[|,;]/) : raw;
  const out: string[] = [];
  for (const p of parts) {
    const tag = normalizeQuery(p);
    if (tag && tag.length <= MAX_TAG_LENGTH && !out.includes(tag)) out.push(tag);
    if (out.length >= MAX_TAGS_PER_KEYWORD) break;
  }
  return out;
}

/** Page cible acceptée : adresse http(s) ou chemin du site commençant par « / ». */
export function normalizePage(raw: string): string | null | "invalid" {
  const v = raw.trim();
  if (v === "") return null;
  if (v.startsWith("/") && !v.startsWith("//")) return v;
  try {
    const u = new URL(v);
    return u.protocol === "http:" || u.protocol === "https:" ? v : "invalid";
  } catch {
    return "invalid";
  }
}

interface RawRecord {
  line: number;
  cells: string[];
}

/** Découpe le texte en enregistrements (guillemets, séparateur, retours de ligne). */
function splitRecords(text: string, delimiter: string | null): RawRecord[] {
  const records: RawRecord[] = [];
  let cells: string[] = [];
  let cell = "";
  let inQuotes = false;
  let line = 1;
  let startLine = 1;
  const pushCell = () => {
    cells.push(cell);
    cell = "";
  };
  const pushRecord = () => {
    pushCell();
    records.push({ line: startLine, cells });
    cells = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else inQuotes = false;
      } else {
        if (ch === "\n") line++;
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && delimiter !== null && cell === "") inQuotes = true;
    else if (delimiter !== null && ch === delimiter) pushCell();
    else if (ch === "\r") {
      if (text[i + 1] === "\n") i++;
      pushRecord();
      line++;
      startLine = line;
    } else if (ch === "\n") {
      pushRecord();
      line++;
      startLine = line;
    } else cell += ch;
  }
  if (cell !== "" || cells.length > 0) pushRecord();
  return records;
}

/** Séparateur le plus fréquent (hors guillemets) sur la première ligne non vide ; null si aucun. */
export function detectDelimiter(text: string): ";" | "," | "\t" | null {
  const first = text.split(/\r\n|\n|\r/).find((l) => l.trim() !== "");
  if (!first) return null;
  const counts = { ";": 0, ",": 0, "\t": 0 };
  let inQuotes = false;
  for (const ch of first) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && ch in counts) counts[ch as keyof typeof counts]++;
  }
  const best = (Object.entries(counts) as [";" | "," | "\t", number][]).sort((a, b) => b[1] - a[1])[0];
  return best[1] > 0 ? best[0] : null;
}

const QUERY_HEADERS = ["mot-cle", "mot cle", "motcle", "mots-cles", "mots cles", "requete", "requetes", "keyword", "keywords", "query", "queries", "mot-clé", "mots-clés", "requête", "requêtes"];
const TAG_HEADERS = ["etiquette", "etiquettes", "étiquette", "étiquettes", "tag", "tags", "label", "labels"];
const PAGE_HEADERS = ["page", "pages", "url", "page cible", "page-cible", "target", "target page"];

const headerKey = (s: string) => normalizeQuery(s.replace(/^﻿/, ""));

/** Colonnes d'après la première ligne si c'est un en-tête reconnu ; null sinon. */
function readHeader(cells: string[]): { query: number; tags: number; page: number } | null {
  const keys = cells.map(headerKey);
  const find = (names: string[]) => keys.findIndex((k) => names.includes(k));
  const query = find(QUERY_HEADERS);
  const tags = find(TAG_HEADERS);
  const page = find(PAGE_HEADERS);
  if (query === -1 && tags === -1 && page === -1) return null;
  // Un en-tête sans colonne « mot-clé » reconnue mais avec d'autres titres : la 1re colonne reste le mot-clé.
  return { query: query === -1 ? 0 : query, tags, page };
}

/** Analyse le contenu d'un fichier et produit le rapport d'import. */
export function parseKeywordFile(textIn: string, options: ParseOptions = {}): ImportReport {
  const max = options.max ?? MAX_KEYWORDS_PER_SITE;
  const text = textIn.replace(/^﻿/, "");
  const asTxt = options.format === "txt" || (options.format !== "csv" && /\.txt$/i.test(options.fileName ?? ""));
  const delimiter = asTxt ? null : detectDelimiter(text);
  const records = splitRecords(text, delimiter).filter((r) => r.cells.some((c) => c.trim() !== ""));

  let columns = { query: 0, tags: 1, page: 2 };
  let hasHeader = false;
  if (!asTxt && records.length > 0) {
    const header = readHeader(records[0].cells);
    if (header) {
      columns = header;
      hasHeader = true;
      records.shift();
    }
  }

  const known = new Set((options.existingQueries ?? []).map(normalizeQuery));
  let remaining = Math.max(0, max - Math.max(0, options.trackedCount ?? 0));
  const seen = new Set<string>();
  const valid: ImportRow[] = [];
  const skipped: ImportSkipped[] = [];

  for (const rec of records) {
    const cell = (i: number) => (i >= 0 && i < rec.cells.length ? rec.cells[i] : "");
    const query = normalizeQuery(cell(columns.query));
    const skip = (reason: ImportSkipReason) => skipped.push({ line: rec.line, query, reason });
    if (query === "") {
      skip("empty");
      continue;
    }
    if (query.length > MAX_QUERY_LENGTH) {
      skip("too-long");
      continue;
    }
    const page = normalizePage(cell(columns.page));
    if (page === "invalid") {
      skip("invalid-page");
      continue;
    }
    if (known.has(query)) {
      skip("already-tracked");
      continue;
    }
    if (seen.has(query)) {
      skip("duplicate");
      continue;
    }
    seen.add(query);
    if (remaining <= 0) {
      skip("over-cap");
      continue;
    }
    remaining--;
    valid.push({ query, tags: normalizeTags(cell(columns.tags)), page });
  }

  return { valid, skipped, delimiter, hasHeader, remaining, summary: summarizeReport(valid.length, skipped) };
}

/** « 12 valides, 3 ignorés (doublon dans le fichier : 2, déjà suivi : 1) ». */
export function summarizeReport(validCount: number, skipped: readonly ImportSkipped[]): string {
  const valid = `${validCount} ${validCount > 1 ? "valides" : "valide"}`;
  if (skipped.length === 0) return `${valid}, aucun ignoré`;
  const byReason = new Map<ImportSkipReason, number>();
  for (const s of skipped) byReason.set(s.reason, (byReason.get(s.reason) ?? 0) + 1);
  const detail = [...byReason.entries()].map(([reason, n]) => `${IMPORT_SKIP_LABELS[reason]} : ${n}`).join(", ");
  return `${valid}, ${skipped.length} ${skipped.length > 1 ? "ignorés" : "ignoré"} (${detail})`;
}
