import { DATAFORSEO_MONTHLY_CAP_USD } from "@/lib/seo/rank-types";

/** Configuration, tarifs d'estimation et lecture des identifiants DataForSEO. */

export const DATAFORSEO_BASE_URL = "https://api.dataforseo.com/v3";

/** Délai d'attente d'une requête HTTP (ms). */
export const DATAFORSEO_TIMEOUT_MS = 60_000;

/** Plafond mensuel par défaut (dollars) ; le client l'accepte en paramètre (`monthlyCapUsd`). */
export const DEFAULT_MONTHLY_CAP_USD = DATAFORSEO_MONTHLY_CAP_USD;

/** SERP, file standard : 0,0006 $ par page de 10 résultats (profondeur facturée par tranches de 10). */
export const SERP_STANDARD_COST_PER_PAGE_USD = 0.0006;
/**
 * SERP en direct (file « live ») : 0,002 $ la page de base de 10 résultats. La file standard (task_post) coûte 0,0006 $ la page
 * mais n'est pas immédiate.
 */
export const SERP_LIVE_COST_PER_PAGE_USD = 0.002;
/** Résultats par page facturée. */
export const SERP_PAGE_SIZE = 10;
/** Profondeur par défaut d'un relevé : le top 100 (10 pages + 1 page anti-SERP empoisonnée = 0,0066 $ par tâche). */
export const SERP_DEFAULT_DEPTH = 100;
/** Page supplémentaire facturée par DataForSEO lorsque `resolve_poisoned_results: true` est activé. */
export const SERP_POISONED_EXTRA_PAGES = 1;
/**
 * Délai d'attente d'une SERP en direct : `resolve_goto_urls: true` peut ajouter jusqu'à ~40 s à la réponse, que les 60 s
 * ordinaires ne couvrent pas avec marge. Reste sous les 120 s de `proxy_read_timeout` (nginx), pour répondre avant le proxy.
 */
export const DATAFORSEO_LIVE_SERP_TIMEOUT_MS = 90_000;
/** Nombre maximal de tâches par requête task_post (limite DataForSEO). */
export const SERP_MAX_TASKS_PER_POST = 100;
/** Priorité des tâches SERP : 1 = file standard (0,0006 $ la page). 2 serait la file PRIORITAIRE, facturée le double : jamais utilisée. */
export const SERP_STANDARD_PRIORITY = 1;

/** Labs : 0,012 $ par requête + 0,00012 $ par résultat demandé. */
export const LABS_COST_PER_REQUEST_USD = 0.012;
export const LABS_COST_PER_RESULT_USD = 0.00012;
/** Mots-clés par requête keyword_overview (limite DataForSEO Labs). */
export const KEYWORD_OVERVIEW_MAX_KEYWORDS = 700;

/**
 * API Backlinks (endpoints /backlinks/.../live) : 0,02 $ par requête + 0,00003 $ par ligne renvoyée (le résumé n'a pas de lignes :
 * 0,02 $). Tarifs d'estimation d'après la documentation DataForSEO, à confirmer au premier appel réel. Cette API demande
 * une souscription séparée sur le compte DataForSEO.
 */
export const BACKLINKS_COST_PER_REQUEST_USD = 0.02;
export const BACKLINKS_COST_PER_ROW_USD = 0.00003;
/** Lignes maximales par requête Backlinks (limite DataForSEO). */
export const BACKLINKS_MAX_ROWS_PER_REQUEST = 1000;
/** Code de service du compteur de dépense pour tous les appels Backlinks (libellé dans spend-summary-core.ts). */
export const BACKLINKS_SPEND_SERVICE = "backlinks";

/** Arrondi à 6 décimales : évite les dérives des sommes de petits montants. */
export function roundUsd(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

/**
 * Coût estimé de `taskCount` tâches SERP à la profondeur `depth`, en file standard (défaut) ou en direct (`live`). Seul calcul
 * des devis SERP. Inclut par défaut la page de base que `resolve_poisoned_results` facture en plus par tâche.
 */
export function estimateSerpTasksCost(
  taskCount: number,
  depth: number = SERP_DEFAULT_DEPTH,
  opts: { resolvePoisoned?: boolean; live?: boolean } = {},
): number {
  const perPage = opts.live ? SERP_LIVE_COST_PER_PAGE_USD : SERP_STANDARD_COST_PER_PAGE_USD;
  const extraPages = opts.resolvePoisoned === false ? 0 : SERP_POISONED_EXTRA_PAGES;
  const pages = Math.max(1, Math.ceil(Math.max(1, depth) / SERP_PAGE_SIZE)) + extraPages;
  return roundUsd(Math.max(0, taskCount) * pages * perPage);
}

/** Coût estimé d'une requête Labs demandant `resultsRequested` résultats. */
export function estimateLabsCost(resultsRequested: number): number {
  return roundUsd(LABS_COST_PER_REQUEST_USD + Math.max(0, resultsRequested) * LABS_COST_PER_RESULT_USD);
}

export type EnvLike = Record<string, string | undefined>;

export interface DataForSeoCredentials {
  login: string;
  password: string;
}

/** Identifiants lus à l'exécution ; null si l'un manque ou est vide. Jamais journalisés. */
export function loadCredentials(env: EnvLike = process.env): DataForSeoCredentials | null {
  const login = env.DATAFORSEO_LOGIN?.trim();
  const password = env.DATAFORSEO_PASSWORD?.trim();
  if (!login || !password) return null;
  return { login, password };
}

export function isDataForSeoConfigured(env: EnvLike = process.env): boolean {
  return loadCredentials(env) !== null;
}

/** Coût estimé d'une requête Backlinks demandant `rows` lignes (0 pour le résumé). */
export function estimateBacklinksCost(rows: number): number {
  return roundUsd(BACKLINKS_COST_PER_REQUEST_USD + Math.max(0, rows) * BACKLINKS_COST_PER_ROW_USD);
}
