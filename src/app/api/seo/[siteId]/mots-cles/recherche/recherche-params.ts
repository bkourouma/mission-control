/**
 * Lecture et validation (pures) des paramètres des routes de recherche de mots-clés : adresse (GET) et corps JSON (POST).
 *
 * Commun : `q` (mot-clé), `lieu` (code du lieu), `langue`. En GET, `lieu` et `langue` absents reprennent le pays et la
 * langue du site (`defaults`). En POST, le corps porte `{ query, locationCode, languageCode, refresh?, maxCostUsd? }` :
 * le POST confirme un devis, tout y est explicite.
 * Idées : `mode`, `limite` (GET) / `limit` (POST), filtre (mêmes noms d'adresse que l'export ; objet `filter` en POST),
 * `tri` / `sort`, `page`, `taille` / `pageSize`, `groupes=1` / `clusters`.
 * Toute erreur de saisie est une `HttpError(400)` au message français.
 */
import { HttpError } from "@/lib/http";
import { IDEAS_DEFAULT_LIMIT, IDEAS_MAX_LIMIT } from "@/lib/seo/keywords-research/cost";
import type { SerpDetail } from "@/lib/seo/keywords-research/engine-types";
import { filterFromSearchParams, FilterInputError, PAGE_SIZE_DEFAULT, PAGE_SIZE_MAX, parseSort, type SortSpec } from "@/lib/seo/keywords-research/filters";
import {
  IDEA_MODE_IDS,
  isIdeaMode,
  keywordSearchParamsSchema,
  parseKeywordFilter,
  type IdeaMode,
  type KeywordFilter,
  type KeywordSearchParams,
  type ParsedKeywordFilter,
} from "@/lib/seo/keywords-research/types";

export const SERP_DETAILS = ["urls", "traffic", "counts"] as const;
export const DEFAULT_SERP_DETAIL: SerpDetail = "traffic";

/** Noms français acceptés en plus des identifiants du mode (comme l'export). */
const MODE_ALIASES: Record<string, IdeaMode> = { large: "broad", expression: "phrase", exacte: "exact" };

const MAX_COST_ERROR = "Le coût maximal doit être un nombre positif ou nul.";

/** Valeurs par défaut tirées du site pour un GET. */
export interface SearchDefaults {
  locationCode: number | undefined;
  languageCode: string;
}

/** Recherche confirmée d'un POST : paramètres du mot-clé, forçage et garde-fou de coût. */
export interface RunParams {
  search: KeywordSearchParams;
  refresh: boolean;
  maxCostUsd?: number;
}

export interface IdeasParams {
  search: KeywordSearchParams;
  mode: IdeaMode;
  limit: number;
  filter: KeywordFilter;
  sort: SortSpec;
  page: number;
  pageSize: number;
  clusters: boolean;
}

export type IdeasRunParams = IdeasParams & Omit<RunParams, "search">;

// ─────────────────────────────────────────────────────────────
// Lecture brute
// ─────────────────────────────────────────────────────────────

function textParam(sp: URLSearchParams, name: string): string | undefined {
  const value = sp.get(name)?.trim();
  return value ? value : undefined;
}

function bodyObject(body: unknown): Record<string, unknown> {
  if (body === null || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Le corps doit être un objet JSON.");
  return body as Record<string, unknown>;
}

function searchOf(query: unknown, locationCode: unknown, languageCode: unknown): KeywordSearchParams {
  const parsed = keywordSearchParamsSchema.safeParse({ query, locationCode, languageCode });
  if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? "La recherche est invalide.");
  return parsed.data;
}

/** Recherche d'un GET : `q`, `lieu`, `langue` ; le lieu et la langue du site complètent ce qui manque. */
export function searchFromUrl(sp: URLSearchParams, defaults: SearchDefaults): KeywordSearchParams {
  const lieu = textParam(sp, "lieu");
  let locationCode: number;
  if (lieu === undefined) {
    if (defaults.locationCode === undefined) throw new HttpError(400, "Choisissez un lieu : le pays de ce site n'a pas de code de lieu connu.");
    locationCode = defaults.locationCode;
  } else {
    locationCode = /^\d+$/.test(lieu) ? Number(lieu) : Number.NaN;
  }
  return searchOf(sp.get("q") ?? "", locationCode, textParam(sp, "langue") ?? defaults.languageCode);
}

function booleanField(value: unknown, name: string): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value !== "boolean") throw new HttpError(400, `Le champ « ${name} » doit valoir vrai ou faux.`);
  return value;
}

function maxCostField(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new HttpError(400, MAX_COST_ERROR);
  return value;
}

function runFromObject(b: Record<string, unknown>): RunParams {
  return {
    search: searchOf(b.query, b.locationCode, b.languageCode),
    refresh: booleanField(b.refresh, "refresh"),
    maxCostUsd: maxCostField(b.maxCostUsd),
  };
}

/** Corps d'un POST de fiche. */
export function runFromBody(body: unknown): RunParams {
  return runFromObject(bodyObject(body));
}

// ─────────────────────────────────────────────────────────────
// Dix premiers résultats
// ─────────────────────────────────────────────────────────────

function detailOf(raw: unknown): SerpDetail {
  if (raw === undefined || raw === null || raw === "") return DEFAULT_SERP_DETAIL;
  const detail = SERP_DETAILS.find((d) => d === raw);
  if (!detail) throw new HttpError(400, `Le niveau de détail est invalide (attendu : ${SERP_DETAILS.join(", ")}).`);
  return detail;
}

export const serpDetailFromUrl = (sp: URLSearchParams): SerpDetail => detailOf(textParam(sp, "detail"));

/** Corps d'un POST des dix premiers résultats : `detail` en plus des champs communs. */
export function serpRunFromBody(body: unknown): RunParams & { detail: SerpDetail } {
  const b = bodyObject(body);
  return { ...runFromObject(b), detail: detailOf(typeof b.detail === "string" ? b.detail.trim() : b.detail) };
}

// ─────────────────────────────────────────────────────────────
// Idées
// ─────────────────────────────────────────────────────────────

function modeOf(raw: unknown): IdeaMode {
  if (raw === undefined || raw === null || raw === "") return "broad";
  const key = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  const mode = MODE_ALIASES[key] ?? key;
  if (!isIdeaMode(mode)) throw new HttpError(400, `Le mode est invalide (attendu : ${IDEA_MODE_IDS.join(", ")}).`);
  return mode;
}

/** Entier (nombre ou texte de chiffres) ; undefined si absent ; null si présent mais pas un entier. */
function integerOf(raw: unknown): number | undefined | null {
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (typeof raw === "number") return Number.isSafeInteger(raw) ? raw : null;
  if (typeof raw === "string" && /^\d+$/.test(raw.trim())) return Number(raw.trim());
  return null;
}

function limitOf(raw: unknown): number {
  const n = integerOf(raw);
  if (n === undefined) return IDEAS_DEFAULT_LIMIT;
  if (n === null || n < 1 || n > IDEAS_MAX_LIMIT) throw new HttpError(400, `La limite doit être un entier de 1 à ${IDEAS_MAX_LIMIT}.`);
  return n;
}

function pageOf(raw: unknown): number {
  const n = integerOf(raw);
  if (n === undefined) return 1;
  if (n === null || n < 1) throw new HttpError(400, "La page doit être un entier supérieur ou égal à 1.");
  return n;
}

function pageSizeOf(raw: unknown): number {
  const n = integerOf(raw);
  if (n === undefined) return PAGE_SIZE_DEFAULT;
  if (n === null || n < 1 || n > PAGE_SIZE_MAX) throw new HttpError(400, `La taille de page doit être un entier de 1 à ${PAGE_SIZE_MAX}.`);
  return n;
}

function sortOf(raw: unknown): SortSpec {
  if (raw !== undefined && raw !== null && typeof raw !== "string") throw new HttpError(400, "Le tri demandé est invalide.");
  try {
    return parseSort(raw);
  } catch (err) {
    if (err instanceof FilterInputError) throw new HttpError(400, err.message);
    throw err;
  }
}

function filterOf(parsed: ParsedKeywordFilter): KeywordFilter {
  if (!parsed.ok) throw new HttpError(400, parsed.error);
  return parsed.filter;
}

function clustersFromUrl(raw: string | undefined): boolean {
  if (raw === undefined) return false;
  if (raw === "1" || raw === "true") return true;
  if (raw === "0" || raw === "false") return false;
  throw new HttpError(400, "Le paramètre « groupes » doit valoir 1 ou 0.");
}

/** Idées d'un GET (lecture du cache et devis). */
export function ideasFromUrl(sp: URLSearchParams, defaults: SearchDefaults): IdeasParams {
  return {
    search: searchFromUrl(sp, defaults),
    mode: modeOf(textParam(sp, "mode")),
    limit: limitOf(textParam(sp, "limite")),
    filter: filterOf(filterFromSearchParams(sp)),
    sort: sortOf(textParam(sp, "tri")),
    page: pageOf(textParam(sp, "page")),
    pageSize: pageSizeOf(textParam(sp, "taille")),
    clusters: clustersFromUrl(textParam(sp, "groupes")),
  };
}

/** Idées d'un POST : `{ query, locationCode, languageCode, mode, limit, filter, sort, page, pageSize, clusters, refresh, maxCostUsd }`. */
export function ideasFromBody(body: unknown): IdeasRunParams {
  const b = bodyObject(body);
  const run = runFromObject(b);
  return {
    search: run.search,
    refresh: run.refresh,
    maxCostUsd: run.maxCostUsd,
    mode: modeOf(b.mode),
    limit: limitOf(b.limit),
    filter: filterOf(parseKeywordFilter(b.filter)),
    sort: sortOf(b.sort),
    page: pageOf(b.page),
    pageSize: pageSizeOf(b.pageSize),
    clusters: booleanField(b.clusters, "clusters"),
  };
}
