/**
 * Filtres, tri et pagination partagés de la recherche de mots-clés (pur : aucun import serveur, utilisable dans le navigateur).
 * Le filtre lui-même (`KeywordFilter`, `parseKeywordFilter`, `applyKeywordFilter`) vit dans types.ts et n'est pas recopié ici.
 * Ce module ajoute le tri, la pagination et la sérialisation d'un filtre dans une URL, pour que l'écran et la route parlent pareil.
 * Une valeur inconnue (nulle) passe toujours en dernier dans un tri, quel que soit le sens ; l'entrée n'est jamais modifiée.
 */
import {
  applyKeywordFilter,
  keywordWordCount,
  parseKeywordFilter,
  type FilterableKeywordRow,
  type KeywordFilter,
  type KeywordListItemDto,
  type ParsedKeywordFilter,
} from "./types";

/** Erreur de saisie d'un tri, d'une pagination ou d'un paramètre d'URL (message français, affichable tel quel). */
export class FilterInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FilterInputError";
  }
}

// ─────────────────────────────────────────────────────────────
// Tri
// ─────────────────────────────────────────────────────────────

export const IDEA_SORT_FIELDS = ["keyword", "volume", "difficulty", "cpc", "competition", "wordCount"] as const;
export type IdeaSortField = (typeof IDEA_SORT_FIELDS)[number];
export type SortDirection = "asc" | "desc";

export interface SortSpec {
  field: IdeaSortField;
  direction: SortDirection;
}

/** Tri par défaut : volume décroissant. */
export const DEFAULT_SORT: SortSpec = { field: "volume", direction: "desc" };

/** Ligne triable : les champs du filtre, plus la concurrence. */
export type SortableKeywordRow = FilterableKeywordRow & { competition?: number | null };

/** Minuscules sans accents, pour comparer des mots-clés. */
function foldKeyword(value: string): string {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

function numericValue(row: SortableKeywordRow, field: Exclude<IdeaSortField, "keyword">): number | null {
  const raw = field === "wordCount" ? (typeof row.wordCount === "number" ? row.wordCount : keywordWordCount(row.keyword)) : row[field];
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

/** Tri stable : le tableau d'origine n'est pas modifié ; les valeurs inconnues sont toujours en dernier. */
export function sortRows<T extends SortableKeywordRow>(rows: readonly T[], sort: SortSpec): T[] {
  const sign = sort.direction === "asc" ? 1 : -1;
  const decorated = rows.map((row, index) => ({
    row,
    index,
    key: (sort.field === "keyword" ? foldKeyword(row.keyword) : numericValue(row, sort.field)) as string | number | null,
  }));
  decorated.sort((a, b) => {
    if (a.key === null || b.key === null) {
      if (a.key === null && b.key === null) return a.index - b.index;
      return a.key === null ? 1 : -1;
    }
    if (a.key !== b.key) return (a.key < b.key ? -1 : 1) * sign;
    return a.index - b.index;
  });
  return decorated.map((entry) => entry.row);
}

const MAX_SORT_LENGTH = 40;

/** Lit « volume:desc » ; valeur absente ou vide → tri par défaut ; sens omis → croissant pour le mot-clé, décroissant sinon. */
export function parseSort(value: string | null | undefined): SortSpec {
  if (value === null || value === undefined || value.trim() === "") return { ...DEFAULT_SORT };
  if (value.length > MAX_SORT_LENGTH) throw new FilterInputError("Le tri demandé est invalide.");
  const [fieldRaw, directionRaw, ...rest] = value.trim().split(":");
  if (rest.length > 0) throw new FilterInputError("Le tri demandé est invalide.");
  const field = IDEA_SORT_FIELDS.find((f) => f === fieldRaw);
  if (!field) throw new FilterInputError(`Le champ de tri est invalide (attendu : ${IDEA_SORT_FIELDS.join(", ")}).`);
  if (directionRaw === undefined || directionRaw === "") return { field, direction: field === "keyword" ? "asc" : "desc" };
  if (directionRaw !== "asc" && directionRaw !== "desc") throw new FilterInputError("Le sens du tri est invalide (attendu : asc ou desc).");
  return { field, direction: directionRaw };
}

export function formatSort(sort: SortSpec): string {
  return `${sort.field}:${sort.direction}`;
}

// ─────────────────────────────────────────────────────────────
// Pagination
// ─────────────────────────────────────────────────────────────

export const PAGE_SIZE_DEFAULT = 50;
export const PAGE_SIZE_MAX = 200;

export interface Page<T> {
  rows: T[];
  page: number;
  pageSize: number;
  pageCount: number;
  total: number;
}

function toInt(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.floor(value) : fallback;
}

/** Page 1-based ; une page hors bornes est ramenée dans les bornes ; zéro ligne → une page vide. */
export function paginate<T>(rows: readonly T[], page: number | undefined, pageSize: number | undefined): Page<T> {
  const size = Math.min(PAGE_SIZE_MAX, Math.max(1, toInt(pageSize, PAGE_SIZE_DEFAULT)));
  const pageCount = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(pageCount, Math.max(1, toInt(page, 1)));
  const start = (current - 1) * size;
  return { rows: rows.slice(start, start + size), page: current, pageSize: size, pageCount, total: rows.length };
}

export interface FilterSortPaginateOptions {
  filter?: KeywordFilter;
  sort?: SortSpec;
  page?: number;
  pageSize?: number;
}

export interface FilterSortPaginateResult<T> {
  rows: T[];
  /** Lignes avant filtre. */
  total: number;
  /** Lignes après filtre. */
  filtered: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

/** Filtre, trie puis découpe en page. */
export function filterSortPaginate<T extends SortableKeywordRow>(rows: readonly T[], options: FilterSortPaginateOptions = {}): FilterSortPaginateResult<T> {
  const kept = options.filter ? applyKeywordFilter(rows, options.filter) : [...rows];
  const sorted = sortRows(kept, options.sort ?? DEFAULT_SORT);
  const pageOut = paginate(sorted, options.page, options.pageSize);
  return { rows: pageOut.rows, total: rows.length, filtered: kept.length, page: pageOut.page, pageSize: pageOut.pageSize, pageCount: pageOut.pageCount };
}

// ─────────────────────────────────────────────────────────────
// Filtre ↔ paramètres d'URL
// ─────────────────────────────────────────────────────────────

const NUMBER_PARAMS = [
  ["volMin", "volumeMin"],
  ["volMax", "volumeMax"],
  ["kdMin", "difficultyMin"],
  ["kdMax", "difficultyMax"],
  ["cpcMin", "cpcMin"],
  ["cpcMax", "cpcMax"],
  ["motsMin", "wordsMin"],
  ["motsMax", "wordsMax"],
] as const;

/** Tous les paramètres gérés (utile pour les retirer d'une URL avant d'y écrire un filtre). */
export const FILTER_PARAM_NAMES: readonly string[] = [...NUMBER_PARAMS.map(([param]) => param), "intentions", "inclure", "exclure", "elements", "elementsMode"];

/** Écrit le filtre dans des paramètres d'URL (les paramètres de filtre déjà présents dans `into` sont remplacés). */
export function filterToSearchParams(filter: KeywordFilter, into: URLSearchParams = new URLSearchParams()): URLSearchParams {
  for (const name of FILTER_PARAM_NAMES) into.delete(name);
  for (const [param, key] of NUMBER_PARAMS) {
    const value = filter[key];
    if (typeof value === "number" && Number.isFinite(value)) into.set(param, String(value));
  }
  if (filter.intents && filter.intents.length > 0) into.set("intentions", filter.intents.join(","));
  for (const word of filter.include ?? []) into.append("inclure", word);
  for (const word of filter.exclude ?? []) into.append("exclure", word);
  if (filter.serpFeatures && filter.serpFeatures.length > 0) {
    into.set("elements", filter.serpFeatures.join(","));
    if (filter.serpFeaturesMode) into.set("elementsMode", filter.serpFeaturesMode);
  }
  return into;
}

const NUMBER_PATTERN = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

function readList(sp: URLSearchParams, name: string): string[] | undefined {
  const parts = sp
    .getAll(name)
    .flatMap((value) => value.split(","))
    .map((part) => part.trim())
    .filter((part) => part !== "");
  return parts.length > 0 ? parts : undefined;
}

/** Lit un filtre dans des paramètres d'URL ; la validation passe par `parseKeywordFilter`. Un paramètre vide est ignoré. */
export function filterFromSearchParams(sp: URLSearchParams): ParsedKeywordFilter {
  const raw: Record<string, unknown> = {};
  for (const [param, key] of NUMBER_PARAMS) {
    const text = sp.get(param)?.trim();
    if (!text) continue;
    if (!NUMBER_PATTERN.test(text)) return { ok: false, error: `Le paramètre « ${param} » n'est pas un nombre lisible.` };
    raw[key] = Number(text);
  }
  const intents = readList(sp, "intentions");
  if (intents) raw.intents = intents;
  const include = sp.getAll("inclure").filter((word) => word.trim() !== "");
  if (include.length > 0) raw.include = include;
  const exclude = sp.getAll("exclure").filter((word) => word.trim() !== "");
  if (exclude.length > 0) raw.exclude = exclude;
  const features = readList(sp, "elements");
  if (features) raw.serpFeatures = features;
  const mode = sp.get("elementsMode")?.trim();
  if (mode) raw.serpFeaturesMode = mode;
  return parseKeywordFilter(raw);
}

// ─────────────────────────────────────────────────────────────
// Éléments de liste
// ─────────────────────────────────────────────────────────────

/** Ligne filtrable et triable d'un élément de liste, d'après ses chiffres figés ; données absentes → champs nuls. */
export function listItemToRow(item: KeywordListItemDto): FilterableKeywordRow & { competition: number | null; wordCount: number } {
  const data = item.data;
  return {
    keyword: item.keyword,
    volume: data?.volume ?? null,
    difficulty: data?.difficulty ?? null,
    intent: data?.intent ?? null,
    cpc: data?.cpc ?? null,
    competition: data?.competition ?? null,
    wordCount: keywordWordCount(item.keyword),
    serpFeatures: data?.serpFeatures ?? [],
  };
}
