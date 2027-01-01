import {
  KEYWORD_OVERVIEW_MAX_KEYWORDS,
  LABS_COST_PER_REQUEST_USD,
  LABS_COST_PER_RESULT_USD,
  SERP_LIVE_COST_PER_PAGE_USD,
  SERP_POISONED_EXTRA_PAGES,
  estimateLabsCost,
  estimateSerpTasksCost,
  roundUsd,
} from "@/lib/dataforseo/config";
import { MAX_SEEDS, normalizeKeyword, SERP_OVERVIEW_SIZE, type IdeaMode } from "./types";

/**
 * Appels DataForSEO prévus pour la recherche de mots-clés (F13), coûts estimés et clés du cache.
 *
 * Module PUR : aucun import serveur (ni Prisma, ni node:*). Il sert aussi aux écrans, qui affichent le coût
 * avant tout clic payant. Les estimations ne facturent rien : le plafond mensuel est appliqué par le client DataForSEO.
 *
 * Les formes de réponse sont à confirmer au premier appel réel.
 * Seul le point d'entrée déjà utilisé par le client (`keyword_overview`) est certain ; les autres suivent la
 * documentation DataForSEO connue (`confirmed: false`) et sont à vérifier avant mise en production.
 */

// ---------------------------------------------------------------------------------------------------------------------
// Tarifs et limites
// ---------------------------------------------------------------------------------------------------------------------

/** Résultats demandés par défaut pour une recherche d'idées. */
export const IDEAS_DEFAULT_LIMIT = 700;
/** Résultats maximaux d'une recherche d'idées (limite DataForSEO Labs). */
export const IDEAS_MAX_LIMIT = 1000;
/** Mots-clés de départ maximaux d'une stratégie de contenu. */
export const STRATEGY_MAX_SEEDS = MAX_SEEDS;
/** Pages du haut du classement lues pour un mot-clé. */
export const SERP_TOP_RESULTS = SERP_OVERVIEW_SIZE;
export { SERP_LIVE_COST_PER_PAGE_USD };
/** Un relevé des 10 premiers résultats en direct : la page demandée et la page de vérification, soit 0,004 $. */
export const SERP_TOP10_LIVE_COST_USD = estimateSerpTasksCost(1, SERP_TOP_RESULTS, { live: true });

// ---------------------------------------------------------------------------------------------------------------------
// Catalogue des appels
// ---------------------------------------------------------------------------------------------------------------------

export type LabsCallFamily = "labs" | "serp";

export type LabsCallId =
  | "keyword_overview"
  | "keyword_ideas"
  | "related_keywords"
  | "keyword_suggestions"
  | "bulk_keyword_difficulty"
  | "search_intent"
  | "bulk_traffic_estimation"
  | "serp_competitors"
  | "serp_top10";

export interface LabsCallPricing {
  /** Dollars par requête. */
  perRequestUsd: number;
  /** Dollars par élément (résultat Labs, ou page de 10 résultats pour le SERP). */
  perItemUsd: number;
  /** Formule lisible. */
  formula: string;
}

export interface LabsCall {
  /** Identifiant stable (utilisé dans le détail du coût et les journaux). */
  id: LabsCallId;
  /** À quoi sert l'appel. */
  purpose: string;
  /** Chemin sous le préfixe `/v3`, ajouté par le client. */
  endpoint: string;
  family: LabsCallFamily;
  pricing: LabsCallPricing;
  /**
   * Éléments maximaux par requête : mots-clés ou pages en entrée pour les appels « en lot », résultats pour les
   * recherches d'idées.
   */
  maxItemsPerRequest: number;
  /** Vrai si le point d'entrée est déjà utilisé par le client existant ; faux : d'après la documentation, à confirmer. */
  confirmed: boolean;
  /** Précision de conception éventuelle. */
  note?: string;
}

const LABS_PRICING: LabsCallPricing = {
  perRequestUsd: LABS_COST_PER_REQUEST_USD,
  perItemUsd: LABS_COST_PER_RESULT_USD,
  formula: "0,012 $ par requête + 0,00012 $ par résultat",
};

const SERP_LIVE_PRICING: LabsCallPricing = {
  perRequestUsd: SERP_LIVE_COST_PER_PAGE_USD * SERP_POISONED_EXTRA_PAGES,
  perItemUsd: SERP_LIVE_COST_PER_PAGE_USD,
  formula: "0,002 $ par page de 10 résultats + 1 page de vérification par requête (file live)",
};

/** Mots interrogatifs du mode « questions » (français), utilisés dans le filtre envoyé à Labs. */
export const QUESTION_WORDS = [
  "comment",
  "pourquoi",
  "quand",
  "quel",
  "quelle",
  "quels",
  "quelles",
  "qui",
  "que",
  "quoi",
  "où",
  "combien",
  "est-ce que",
] as const;

export const LABS_CALLS: readonly LabsCall[] = [
  {
    id: "keyword_overview",
    purpose: "Fiche de mots-clés : volume, tendance, difficulté, intention, CPC, concurrence.",
    endpoint: "/dataforseo_labs/google/keyword_overview/live",
    family: "labs",
    pricing: LABS_PRICING,
    maxItemsPerRequest: KEYWORD_OVERVIEW_MAX_KEYWORDS,
    confirmed: true,
  },
  {
    id: "keyword_ideas",
    purpose: "Idées de mots-clés par correspondance large, expression ou exacte.",
    endpoint: "/dataforseo_labs/google/keyword_ideas/live",
    family: "labs",
    pricing: LABS_PRICING,
    maxItemsPerRequest: IDEAS_MAX_LIMIT,
    confirmed: false,
    note: "Les modes « expression » et « exacte » ajoutent un filtre sur le texte du mot-clé, appliqué côté Labs.",
  },
  {
    id: "related_keywords",
    purpose: "Termes associés au mot-clé, d'après les recherches liées de Google.",
    endpoint: "/dataforseo_labs/google/related_keywords/live",
    family: "labs",
    pricing: LABS_PRICING,
    maxItemsPerRequest: IDEAS_MAX_LIMIT,
    confirmed: false,
  },
  {
    id: "keyword_suggestions",
    purpose: "Suggestions de saisie contenant le mot-clé, et questions.",
    endpoint: "/dataforseo_labs/google/keyword_suggestions/live",
    family: "labs",
    pricing: LABS_PRICING,
    maxItemsPerRequest: IDEAS_MAX_LIMIT,
    confirmed: false,
    note: `Le mode « questions » passe par cet appel avec un filtre sur les mots interrogatifs (${QUESTION_WORDS.join(", ")}) : le coût est celui d'une recherche de suggestions.`,
  },
  {
    id: "bulk_keyword_difficulty",
    purpose: "Difficulté de nombreux mots-clés en une requête.",
    endpoint: "/dataforseo_labs/google/bulk_keyword_difficulty/live",
    family: "labs",
    pricing: LABS_PRICING,
    maxItemsPerRequest: 1000,
    confirmed: false,
  },
  {
    id: "search_intent",
    purpose: "Intention de recherche (information, navigation, commerciale, transaction).",
    endpoint: "/dataforseo_labs/google/search_intent/live",
    family: "labs",
    pricing: LABS_PRICING,
    maxItemsPerRequest: 1000,
    confirmed: false,
  },
  {
    id: "bulk_traffic_estimation",
    purpose: "Trafic estimé de pages ou de domaines (aperçu des 10 premiers résultats).",
    endpoint: "/dataforseo_labs/google/bulk_traffic_estimation/live",
    family: "labs",
    pricing: LABS_PRICING,
    maxItemsPerRequest: 1000,
    confirmed: false,
    note: "Le nombre de mots-clés par page se lit avec ranked_keywords, déjà utilisé par le client ; il n'est pas compté ici.",
  },
  {
    id: "serp_competitors",
    purpose: "Sites qui se partagent les résultats d'un ensemble de mots-clés.",
    endpoint: "/dataforseo_labs/google/serp_competitors/live",
    family: "labs",
    pricing: LABS_PRICING,
    maxItemsPerRequest: 200,
    confirmed: false,
  },
  {
    id: "serp_top10",
    purpose: "Les 10 premiers résultats de Google pour un mot-clé, en direct.",
    endpoint: "/serp/google/organic/live/advanced",
    family: "serp",
    pricing: SERP_LIVE_PRICING,
    maxItemsPerRequest: 1,
    confirmed: false,
    note: "Un mot-clé par requête, profondeur 10, file live (jamais la file prioritaire).",
  },
];

/** Appel de recherche d'idées utilisé par chaque mode. */
export const IDEAS_MODE_CALL: Record<IdeaMode, LabsCallId> = {
  broad: "keyword_ideas",
  phrase: "keyword_ideas",
  exact: "keyword_ideas",
  related: "related_keywords",
  suggestions: "keyword_suggestions",
  questions: "keyword_suggestions",
};

// ---------------------------------------------------------------------------------------------------------------------
// Estimateurs
// ---------------------------------------------------------------------------------------------------------------------

export interface CostLine {
  id: LabsCallId;
  /** Nombre de requêtes. */
  count: number;
  usd: number;
}

export interface CostEstimate {
  usd: number;
  calls: CostLine[];
}

function nonNegativeInt(n: number): number {
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
}

function estimateOf(calls: CostLine[]): CostEstimate {
  const kept = calls.filter((c) => c.count > 0);
  return { usd: roundUsd(kept.reduce((sum, c) => sum + c.usd, 0)), calls: kept };
}

function maxItemsOf(id: LabsCallId): number {
  return LABS_CALLS.find((c) => c.id === id)?.maxItemsPerRequest ?? 1;
}

/** Une requête Labs par lot de `maxItemsPerRequest` éléments. */
function labsBatched(id: LabsCallId, items: number): CostLine {
  const maxPerRequest = maxItemsOf(id);
  let count = 0;
  let usd = 0;
  for (let left = nonNegativeInt(items); left > 0; left -= maxPerRequest) {
    count += 1;
    usd += estimateLabsCost(Math.min(left, maxPerRequest));
  }
  return { id, count, usd: roundUsd(usd) };
}

function serpTop10Line(requests: number): CostLine {
  const count = nonNegativeInt(requests);
  return { id: "serp_top10", count, usd: estimateSerpTasksCost(count, SERP_TOP_RESULTS, { live: true }) };
}

/** Ramène une limite de résultats dans [1, IDEAS_MAX_LIMIT] ; valeur absente ou invalide : limite par défaut. */
export function clampIdeasLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return IDEAS_DEFAULT_LIMIT;
  return Math.min(IDEAS_MAX_LIMIT, Math.max(1, Math.floor(limit)));
}

/** Fiche de `keywordCount` mots-clés (une requête par lot de 700). */
export function estimateKeywordOverviewCost(keywordCount: number): CostEstimate {
  return estimateOf([labsBatched("keyword_overview", keywordCount)]);
}

/** Recherche d'idées : une requête demandant `limit` résultats (700 par défaut, 1000 au maximum). */
export function estimateIdeasCost(mode: IdeaMode, limit: number = IDEAS_DEFAULT_LIMIT): CostEstimate {
  return estimateOf([{ id: IDEAS_MODE_CALL[mode], count: 1, usd: estimateLabsCost(clampIdeasLimit(limit)) }]);
}

/** Les 10 premiers résultats d'un mot-clé. */
export function estimateSerpTop10Cost(): CostEstimate {
  return estimateOf([serpTop10Line(1)]);
}

/** Trafic estimé de `pageCount` pages (une requête par lot). */
export function estimatePageMetricsCost(pageCount: number): CostEstimate {
  return estimateOf([labsBatched("bulk_traffic_estimation", pageCount)]);
}

export function estimateBulkDifficultyCost(keywordCount: number): CostEstimate {
  return estimateOf([labsBatched("bulk_keyword_difficulty", keywordCount)]);
}

export function estimateSearchIntentCost(keywordCount: number): CostEstimate {
  return estimateOf([labsBatched("search_intent", keywordCount)]);
}

/** Fiche complète d'un mot-clé : fiche + 10 premiers résultats + trafic des 10 pages. */
export function estimateKeywordCardCost(): CostEstimate {
  return estimateOf([
    ...estimateKeywordOverviewCost(1).calls,
    ...estimateSerpTop10Cost().calls,
    ...estimatePageMetricsCost(SERP_TOP_RESULTS).calls,
  ]);
}

/**
 * Stratégie de contenu : par mot-clé de départ, les 10 premiers résultats et le trafic de leurs pages ; puis la fiche
 * de l'ensemble des mots de départ. Au plus `STRATEGY_MAX_SEEDS` mots de départ sont comptés.
 */
export function estimateStrategyCost(seedCount: number): CostEstimate {
  const seeds = Math.min(STRATEGY_MAX_SEEDS, nonNegativeInt(seedCount));
  const pages: CostLine = {
    id: "bulk_traffic_estimation",
    count: seeds,
    usd: roundUsd(seeds * estimatePageMetricsCost(SERP_TOP_RESULTS).usd),
  };
  return estimateOf([serpTop10Line(seeds), pages, ...estimateKeywordOverviewCost(seeds).calls]);
}

// ---------------------------------------------------------------------------------------------------------------------
// Cache
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Valeurs de la colonne `kind` de `SeoLabsCache` pour la recherche de mots-clés.
 * L'unicité de `SeoLabsCache` est [kind, target, locationCode, languageCode] ; la validité est de 30 jours
 * (`LABS_CACHE_TTL_DAYS` et `isLabsCacheFresh` dans `@/lib/seo/rank-types`, module pur : à réutiliser tel quel).
 */
export const LABS_CACHE_KINDS = {
  overview: "kw_overview",
  serp: "kw_serp",
  ideasBroad: "kw_ideas_broad",
  ideasPhrase: "kw_ideas_phrase",
  ideasExact: "kw_ideas_exact",
  ideasRelated: "kw_ideas_related",
  ideasSuggestions: "kw_ideas_suggestions",
  ideasQuestions: "kw_ideas_questions",
  difficulty: "kw_difficulty",
  intent: "kw_intent",
  pages: "kw_pages",
} as const;

export type KeywordCacheKind = (typeof LABS_CACHE_KINDS)[keyof typeof LABS_CACHE_KINDS];

/** Valeur de `kind` du cache pour un mode de recherche d'idées. */
export const IDEAS_CACHE_KIND: Record<IdeaMode, KeywordCacheKind> = {
  broad: LABS_CACHE_KINDS.ideasBroad,
  phrase: LABS_CACHE_KINDS.ideasPhrase,
  exact: LABS_CACHE_KINDS.ideasExact,
  related: LABS_CACHE_KINDS.ideasRelated,
  suggestions: LABS_CACHE_KINDS.ideasSuggestions,
  questions: LABS_CACHE_KINDS.ideasQuestions,
};

/** JSON canonique : clés triées à tous les niveaux, valeurs `undefined` ignorées. */
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map((v) => (v === undefined ? "null" : canonicalJson(v))).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

/** Empreinte FNV-1a 32 bits, en hexadécimal sur 8 caractères (déterministe, sans node:crypto). */
export function fingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * Colonne `target` de `SeoLabsCache` : « mot-clé » seul, ou « mot-clé|empreinte » quand des paramètres (limite,
 * filtres) changent le résultat. Des paramètres vides donnent la même cible que l'absence de paramètres.
 */
export function keywordCacheTarget(keyword: string, params?: Record<string, unknown>): string {
  // « | » est réservé au séparateur de la cible : il devient un espace avant la normalisation commune.
  const base = normalizeKeyword(keyword.replace(/\|/g, " "));
  const json = params ? canonicalJson(params) : "{}";
  return json === "{}" ? base : `${base}|${fingerprint(json)}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Plafond
// ---------------------------------------------------------------------------------------------------------------------

export interface CapCheck {
  /** Dépense du mois en cours (dollars). */
  spentUsd: number;
  /** Coût estimé de l'action. */
  estimateUsd: number;
  /** Plafond mensuel (dollars). */
  capUsd: number;
}

/** Vrai si l'action dépasserait le plafond (atteindre exactement le plafond reste permis). */
export function wouldExceedCap({ spentUsd, estimateUsd, capUsd }: CapCheck): boolean {
  return roundUsd(spentUsd + estimateUsd) > capUsd;
}

function formatUsd(value: number): string {
  return `${value.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 4 })} $`;
}

/** Message affiché avant le clic quand le plafond serait dépassé. */
export function capReachedMessage({ spentUsd, estimateUsd, capUsd }: CapCheck): string {
  const remaining = Math.max(0, roundUsd(capUsd - spentUsd));
  return `Cette recherche coûterait environ ${formatUsd(estimateUsd)}, mais il ne reste que ${formatUsd(remaining)} sur le plafond mensuel de ${formatUsd(capUsd)} (déjà dépensé : ${formatUsd(spentUsd)}). Elle n'a pas été lancée ; vous pouvez relever le plafond dans les Paramètres ou attendre le mois prochain.`;
}
