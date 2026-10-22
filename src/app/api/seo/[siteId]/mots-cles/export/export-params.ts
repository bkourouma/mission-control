/**
 * Lecture et validation (pures) des paramètres de l'export des mots-clés : adresse (GET) ou corps JSON (POST), mêmes champs.
 *
 * Champs : `source` (idees | liste), `q`, `lieu`, `langue`, `mode`, `limite` (idées) ; `liste` (identifiant de liste) ;
 * `keywords` (POST seulement : sélection de 1 à 5 000 mots-clés à exporter) ;
 * `format` (csv | xlsx), `colonnes` (ids séparés par des virgules, ou tableau en POST), `tri` (« volume:desc »), filtre.
 * Le filtre vient des paramètres d'adresse (`volMin`, `inclure`...) en GET et d'un objet `filtre` en POST.
 * Toute erreur de saisie est une `HttpError(400)` au message français.
 */
import { HttpError } from "@/lib/http";
import { filterFromSearchParams, FilterInputError, parseSort, type SortSpec } from "@/lib/seo/keywords-research/filters";
import { IDEAS_DEFAULT_LIMIT, IDEAS_MAX_LIMIT } from "@/lib/seo/keywords-research/cost";
import {
  IDEA_MODE_IDS,
  isIdeaMode,
  keywordSearchParamsSchema,
  MAX_KEYWORD_LENGTH,
  normalizeKeyword,
  parseKeywordFilter,
  type IdeaMode,
  type KeywordFilter,
  type KeywordSearchParams,
  type ParsedKeywordFilter,
} from "@/lib/seo/keywords-research/types";

export const EXPORT_SOURCES = ["idees", "liste"] as const;
export type ExportSource = (typeof EXPORT_SOURCES)[number];
export const EXPORT_FORMATS = ["csv", "xlsx"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

const MAX_COLUMNS = 50;
const MAX_LIST_ID_LENGTH = 100;
/** Nombre maximal de mots-clés dans une sélection à exporter. */
export const MAX_EXPORT_KEYWORDS = 5000;
/** Plafond du corps JSON de l'export (POST) : 5 000 mots-clés de 100 caractères accentués, plus filtre et colonnes, tiennent largement dans 2 Mio. */
export const EXPORT_BODY_MAX_BYTES = 2 * 1024 * 1024;

/** Noms français acceptés en plus des identifiants du mode de recherche. */
const MODE_ALIASES: Record<string, IdeaMode> = { large: "broad", expression: "phrase", exacte: "exact" };

export interface ExportParams {
  source: ExportSource;
  format: ExportFormat;
  /** Ids de colonnes demandés (vide = colonnes par défaut) ; leur validité est vérifiée par `resolveExportColumns`. */
  columns: string[];
  filter: KeywordFilter;
  sort: SortSpec;
  /** Source « idées » : recherche déjà faite dont on relit le cache. */
  search?: KeywordSearchParams & { mode: IdeaMode; limit: number };
  /** Source « liste » : identifiant de la liste. */
  listId?: string;
  /** Sélection facultative (POST) : mots-clés normalisés, sans doublon ; seuls ces mots-clés sont exportés. */
  keywords?: string[];
}

/** Valeurs brutes lues avant validation. */
export interface RawExport {
  source?: string;
  q?: string;
  lieu?: string;
  langue?: string;
  mode?: string;
  limite?: string;
  liste?: string;
  format?: string;
  colonnes: string[];
  tri?: string;
  filter: ParsedKeywordFilter;
  /** Sélection brute (POST uniquement), validée par `parseExportParams`. */
  keywords?: unknown;
}

function textOf(value: unknown, name: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string") throw new HttpError(400, `Le paramètre « ${name} » doit être un texte.`);
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

function columnsOf(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  const parts: unknown[] | null = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : null;
  if (!parts) throw new HttpError(400, "Le paramètre « colonnes » doit être une liste.");
  const ids = parts.map((part) => {
    if (typeof part !== "string") throw new HttpError(400, "Le paramètre « colonnes » doit être une liste de textes.");
    return part.trim();
  });
  const kept = [...new Set(ids.filter((id) => id !== ""))];
  if (kept.length > MAX_COLUMNS) throw new HttpError(400, "Trop de colonnes demandées.");
  return kept;
}

/** Paramètres d'adresse (GET). */
export function rawFromSearchParams(sp: URLSearchParams): RawExport {
  const get = (name: string) => textOf(sp.get(name), name);
  return {
    source: get("source"),
    q: get("q"),
    lieu: get("lieu"),
    langue: get("langue"),
    mode: get("mode"),
    limite: get("limite"),
    liste: get("liste"),
    format: get("format"),
    colonnes: columnsOf(sp.getAll("colonnes").join(",")),
    tri: get("tri"),
    filter: filterFromSearchParams(sp),
  };
}

/** Corps JSON (POST) : mêmes champs ; le filtre est l'objet `filtre` (`volumeMin`, `include`... voir `KeywordFilter`). */
export function rawFromBody(body: unknown): RawExport {
  if (body === null || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Le corps doit être un objet JSON.");
  const b = body as Record<string, unknown>;
  return {
    source: textOf(b.source, "source"),
    q: textOf(b.q, "q"),
    lieu: textOf(b.lieu, "lieu"),
    langue: textOf(b.langue, "langue"),
    mode: textOf(b.mode, "mode"),
    limite: textOf(b.limite, "limite"),
    liste: textOf(b.liste, "liste"),
    format: textOf(b.format, "format"),
    colonnes: columnsOf(b.colonnes),
    tri: textOf(b.tri, "tri"),
    filter: parseKeywordFilter(b.filtre),
    keywords: b.keywords,
  };
}

/** Sélection de mots-clés : tableau de 1 à 5 000 textes, normalisés et sans doublon. `undefined` si le champ est absent. */
function keywordsOf(value: unknown): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) throw new HttpError(400, "Le paramètre « keywords » doit être une liste de mots-clés.");
  if (value.length > MAX_EXPORT_KEYWORDS) throw new HttpError(400, `La sélection compte trop de mots-clés (${MAX_EXPORT_KEYWORDS} au plus).`);
  const kept = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== "string") throw new HttpError(400, "Le paramètre « keywords » doit être une liste de textes.");
    const keyword = normalizeKeyword(entry);
    if (keyword === "") continue;
    if (keyword.length > MAX_KEYWORD_LENGTH) throw new HttpError(400, `Un mot-clé de la sélection dépasse ${MAX_KEYWORD_LENGTH} caractères.`);
    kept.add(keyword);
  }
  if (kept.size === 0) throw new HttpError(400, "La sélection ne contient aucun mot-clé à exporter.");
  return [...kept];
}

function modeOf(raw: string | undefined): IdeaMode {
  if (raw === undefined) return "broad";
  const key = raw.toLowerCase();
  const mode = MODE_ALIASES[key] ?? key;
  if (!isIdeaMode(mode)) throw new HttpError(400, `Le mode est invalide (attendu : ${IDEA_MODE_IDS.join(", ")}).`);
  return mode;
}

function limitOf(raw: string | undefined): number {
  if (raw === undefined) return IDEAS_DEFAULT_LIMIT;
  const n = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isSafeInteger(n) || n < 1 || n > IDEAS_MAX_LIMIT) throw new HttpError(400, `La limite doit être un entier de 1 à ${IDEAS_MAX_LIMIT}.`);
  return n;
}

function searchOf(raw: RawExport): NonNullable<ExportParams["search"]> {
  if (raw.lieu === undefined) throw new HttpError(400, "Indiquez le lieu de la recherche (paramètre « lieu »).");
  if (raw.langue === undefined) throw new HttpError(400, "Indiquez la langue de la recherche (paramètre « langue »).");
  const parsed = keywordSearchParamsSchema.safeParse({
    query: raw.q ?? "",
    locationCode: /^\d+$/.test(raw.lieu) ? Number(raw.lieu) : Number.NaN,
    languageCode: raw.langue,
  });
  if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? "La recherche est invalide.");
  return { ...parsed.data, mode: modeOf(raw.mode), limit: limitOf(raw.limite) };
}

/** Valide les valeurs brutes. */
export function parseExportParams(raw: RawExport): ExportParams {
  const source = EXPORT_SOURCES.find((s) => s === raw.source);
  if (!source) throw new HttpError(400, `La source de l'export est invalide (attendu : ${EXPORT_SOURCES.join(", ")}).`);
  const format = raw.format === undefined ? "csv" : EXPORT_FORMATS.find((f) => f === raw.format);
  if (!format) throw new HttpError(400, `Le format d'export est invalide (attendu : ${EXPORT_FORMATS.join(", ")}).`);
  if (!raw.filter.ok) throw new HttpError(400, raw.filter.error);
  let sort: SortSpec;
  try {
    sort = parseSort(raw.tri);
  } catch (err) {
    if (err instanceof FilterInputError) throw new HttpError(400, err.message);
    throw err;
  }
  const keywords = keywordsOf(raw.keywords);
  const common = { source, format, columns: raw.colonnes, filter: raw.filter.filter, sort, ...(keywords ? { keywords } : {}) };
  if (source === "idees") return { ...common, search: searchOf(raw) };
  if (raw.liste === undefined) throw new HttpError(400, "Indiquez la liste à exporter (paramètre « liste »).");
  if (raw.liste.length > MAX_LIST_ID_LENGTH) throw new HttpError(400, "L'identifiant de liste est invalide.");
  return { ...common, listId: raw.liste };
}

export const exportParamsFromSearchParams = (sp: URLSearchParams): ExportParams => parseExportParams(rawFromSearchParams(sp));
export const exportParamsFromBody = (body: unknown): ExportParams => parseExportParams(rawFromBody(body));
