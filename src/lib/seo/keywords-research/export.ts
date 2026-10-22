/**
 * Exports CSV et XLSX des mots-clés (côté serveur : exceljs).
 *
 * Règles : une donnée inconnue donne une cellule VIDE, jamais 0. Le CSV suit le format commun des exports (BOM, « ; », CRLF,
 * virgule décimale, neutralisation des formules : `csvCell`, réutilisé) ; en XLSX, les nombres sont de vrais nombres et les
 * textes restent du texte (jamais une formule). Au-delà de `EXPORT_MAX_ROWS`, les lignes sont coupées et la réponse le signale.
 */
import ExcelJS from "exceljs";
import { csvCell, CSV_BOM } from "@/components/seo/ui/data-table-logic";
import { contentDisposition } from "@/app/api/seo/[siteId]/audit/export/csv";
import { HttpError } from "@/lib/http";
import {
  DEFAULT_EXPORT_COLUMNS,
  KEYWORD_EXPORT_COLUMNS,
  KEYWORD_EXPORT_COLUMN_IDS,
  KEYWORD_INTENT_LABELS,
  SERP_FEATURE_LABELS,
  difficultyLabel,
  difficultyLevel,
  keywordWordCount,
  type KeywordExportColumn,
  type KeywordExportColumnInfo,
  type KeywordIdea,
  type KeywordListItemDto,
  type KeywordOverview,
  type SerpFeature,
} from "./types";

/** Plafond de lignes d'un export. */
export const EXPORT_MAX_ROWS = 50_000;

export type ExportCell = string | number | null;
export type ExportRow = Record<KeywordExportColumn, ExportCell>;

const EOL = "\r\n";
const SEPARATOR = ";";

// ─────────────────────────────────────────────────────────────
// Lignes
// ─────────────────────────────────────────────────────────────

const emptyRow = (): ExportRow => Object.fromEntries(KEYWORD_EXPORT_COLUMN_IDS.map((id) => [id, null])) as ExportRow;

function featuresText(features: readonly SerpFeature[] | null | undefined): string | null {
  if (!features || features.length === 0) return null;
  return features.map((f) => SERP_FEATURE_LABELS[f] ?? f).join(", ");
}

function levelText(level: ReturnType<typeof difficultyLevel>): string | null {
  return level ? difficultyLabel(level) : null;
}

function finite(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Ligne d'export d'une idée de mots-clés (lieu et langue de la recherche ; étiquettes et note vides). */
export function ideaToExportRow(idea: KeywordIdea, place: { locationCode: number; languageCode: string }, extra: { collectedAt?: string } = {}): ExportRow {
  return {
    ...emptyRow(),
    keyword: idea.keyword,
    volume: finite(idea.volume),
    difficulty: finite(idea.difficulty),
    difficultyLevel: levelText(idea.difficultyLevel ?? difficultyLevel(idea.difficulty)),
    intent: idea.intent ? KEYWORD_INTENT_LABELS[idea.intent] : null,
    cpc: finite(idea.cpc),
    competition: finite(idea.competition),
    wordCount: finite(idea.wordCount) ?? keywordWordCount(idea.keyword),
    serpFeatures: featuresText(idea.serpFeatures),
    parentTopic: idea.parentTopic ?? null,
    locationCode: place.locationCode,
    languageCode: place.languageCode,
    collectedAt: extra.collectedAt ?? null,
  };
}

/** Ligne d'export d'un élément de liste : chiffres figés à l'ajout, étiquettes jointes par « , », note, date des chiffres. */
export function listItemToExportRow(item: KeywordListItemDto): ExportRow {
  const data: KeywordOverview | null = item.data;
  return {
    ...emptyRow(),
    keyword: item.keyword,
    volume: finite(data?.volume),
    globalVolume: finite(data?.globalVolume),
    difficulty: finite(data?.difficulty),
    difficultyLevel: data ? levelText(data.difficultyLevel ?? difficultyLevel(data.difficulty)) : null,
    intent: data?.intent ? KEYWORD_INTENT_LABELS[data.intent] : null,
    cpc: finite(data?.cpc),
    competition: finite(data?.competition),
    wordCount: keywordWordCount(item.keyword),
    serpFeatures: featuresText(data?.serpFeatures),
    trafficPotential: finite(data?.trafficPotential),
    parentTopic: data?.parentTopic ?? null,
    locationCode: item.locationCode,
    languageCode: item.languageCode,
    tags: item.tags.length > 0 ? item.tags.join(", ") : null,
    note: item.note ? item.note : null,
    collectedAt: item.dataAt,
  };
}

// ─────────────────────────────────────────────────────────────
// Colonnes et plafond
// ─────────────────────────────────────────────────────────────

/** Colonnes demandées, dans l'ordre canonique, sans doublon ; absent ou vide → colonnes par défaut ; id inconnu → erreur 400. */
export function resolveExportColumns(ids: readonly string[] | undefined): KeywordExportColumnInfo[] {
  if (!ids || ids.length === 0) return KEYWORD_EXPORT_COLUMNS.filter((c) => DEFAULT_EXPORT_COLUMNS.includes(c.id));
  const known = new Set<string>(KEYWORD_EXPORT_COLUMN_IDS);
  const unknown = ids.filter((id) => !known.has(id));
  if (unknown.length > 0) {
    const shown = unknown.slice(0, 3).map((id) => `« ${String(id).replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 40)} »`);
    throw new HttpError(400, `Colonne d'export inconnue : ${shown.join(", ")}${unknown.length > 3 ? "…" : ""}.`);
  }
  const wanted = new Set(ids);
  return KEYWORD_EXPORT_COLUMNS.filter((c) => wanted.has(c.id));
}

/** Coupe les lignes au plafond. */
export function limitExportRows<T>(rows: readonly T[], max: number = EXPORT_MAX_ROWS): { rows: T[]; truncated: boolean } {
  return rows.length > max ? { rows: rows.slice(0, max), truncated: true } : { rows: [...rows], truncated: false };
}

// ─────────────────────────────────────────────────────────────
// CSV
// ─────────────────────────────────────────────────────────────

/** CSV complet : BOM, en-têtes = libellés, puis les lignes ; toujours terminé par une fin de ligne. */
export function buildKeywordCsv(columns: readonly KeywordExportColumnInfo[], rows: readonly ExportRow[]): string {
  const header = columns.map((c) => csvCell(c.label)).join(SEPARATOR);
  const lines = rows.map((row) => columns.map((c) => csvCell(row[c.id])).join(SEPARATOR));
  return CSV_BOM + [header, ...lines].join(EOL) + EOL;
}

// ─────────────────────────────────────────────────────────────
// XLSX
// ─────────────────────────────────────────────────────────────

/** Nom de feuille Excel : sans [ ] : * ? / \, sans apostrophe en bord, 31 caractères au plus. */
export function sanitizeSheetName(name: string): string {
  const cleaned = name
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/[[\]:*?/\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 31)
    .replace(/^'+|'+$/g, "")
    .trim();
  return cleaned || "Mots-clés";
}

/** Classeur d'une feuille : en-têtes en gras (ligne figée), nombres numériques, textes en texte (jamais une formule). */
export async function buildKeywordXlsx(columns: readonly KeywordExportColumnInfo[], rows: readonly ExportRow[], sheetName: string): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Mission Control";
  const sheet = workbook.addWorksheet(sanitizeSheetName(sheetName), { views: [{ state: "frozen", ySplit: 1 }] });

  sheet.columns = columns.map((c) => {
    let longest = c.label.length;
    for (const row of rows.slice(0, 500)) {
      const v = row[c.id];
      if (v !== null && v !== undefined) longest = Math.max(longest, String(v).length);
    }
    return { key: c.id, width: Math.min(60, Math.max(c.numeric ? 12 : 14, longest + 2)) };
  });

  const header = sheet.addRow(columns.map((c) => c.label));
  header.font = { bold: true };

  for (const row of rows) {
    const cells = columns.map((c): ExcelJS.CellValue => {
      const v = row[c.id];
      if (v === null || v === undefined) return null;
      if (typeof v === "number") return Number.isFinite(v) ? v : null;
      return c.numeric && v === "" ? null : v;
    });
    sheet.addRow(cells);
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer as ArrayBuffer);
}

// ─────────────────────────────────────────────────────────────
// Noms de fichier et réponses HTTP
// ─────────────────────────────────────────────────────────────

export type ExportKind = "idees" | "liste";
export type ExportExt = "csv" | "xlsx";

/** « mots-cles-<type>-<libellé nettoyé>-AAAA-MM-JJ.<ext> » : uniquement [a-z0-9-], donc aucun guillemet ni retour à la ligne. */
export function exportFilename(kind: ExportKind, label: string, ext: ExportExt, now: Date): string {
  const slug =
    label
      .normalize("NFD")
      .replace(/\p{M}+/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60)
      .replace(/-+$/g, "") || "export";
  return `mots-cles-${kind}-${slug}-${now.toISOString().slice(0, 10)}.${ext}`;
}

const CONTENT_TYPES: Record<ExportExt, string> = {
  csv: "text/csv; charset=utf-8",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

/** Réponse de téléchargement : pièce jointe, jamais de cache ; `X-Export-Truncated: 1` si le plafond de lignes a été atteint. */
export function exportResponse(body: string | Uint8Array, ext: ExportExt, filename: string, truncated = false): Response {
  const headers: Record<string, string> = {
    "Content-Type": CONTENT_TYPES[ext],
    "Content-Disposition": contentDisposition(filename),
    "Cache-Control": "no-store",
  };
  if (truncated) headers["X-Export-Truncated"] = "1";
  return new Response(typeof body === "string" ? body : new Blob([new Uint8Array(body)]), { status: 200, headers });
}

export const csvResponse = (csv: string, filename: string, truncated = false): Response => exportResponse(csv, "csv", filename, truncated);
export const xlsxResponse = (bytes: Uint8Array, filename: string, truncated = false): Response => exportResponse(bytes, "xlsx", filename, truncated);
