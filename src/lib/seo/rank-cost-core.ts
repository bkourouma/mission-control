import { KEYWORD_OVERVIEW_MAX_KEYWORDS, estimateLabsCost, estimateSerpTasksCost, roundUsd } from "@/lib/dataforseo/config";
import { DATAFORSEO_MONTHLY_CAP_USD, RANK_DEPTH, RANK_DEVICES } from "@/lib/seo/rank-types";

/**
 * Estimations de coût du suivi des positions : fonctions PURES (aucun accès base ni réseau), utilisables par le serveur et
 * par les écrans. Estimation, pas facturation : le client DataForSEO applique le plafond mensuel tâche par tâche.
 * La lecture de la base (mots-clés suivis, dépense du mois) est dans `rank-cost.ts`.
 */

/** Semaines par mois moyen (spec). */
export const WEEKS_PER_MONTH = 4.33;

export interface MonthlyCostOptions {
  trackedKeywords: number;
  /** Appareils relevés (2 = ordinateur et mobile). */
  devices?: number;
  capUsd?: number;
  /** Compter le rafraîchissement mensuel des métriques (Labs keyword_overview). */
  includeMetrics?: boolean;
}

export interface MonthlyCostEstimate {
  trackedKeywords: number;
  devices: number;
  /** Tâches SERP lancées chaque semaine (mots-clés x appareils). */
  tasksPerWeek: number;
  weeksPerMonth: number;
  positionsUsd: number;
  metricsUsd: number;
  totalUsd: number;
  capUsd: number;
  withinCap: boolean;
  /** Part du plafond consommée, en % arrondi à 2 décimales (peut dépasser 100). */
  percentOfCap: number;
}

function nonNegativeInt(n: number): number {
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
}

/** Coût d'un rafraîchissement complet des métriques : une requête Labs par lot de 700 mots-clés. */
function metricsCost(keywords: number): number {
  let total = 0;
  for (let left = keywords; left > 0; left -= KEYWORD_OVERVIEW_MAX_KEYWORDS) total += estimateLabsCost(Math.min(left, KEYWORD_OVERVIEW_MAX_KEYWORDS));
  return roundUsd(total);
}

export function estimateMonthlyCost(opts: MonthlyCostOptions): MonthlyCostEstimate {
  const trackedKeywords = nonNegativeInt(opts.trackedKeywords);
  const devices = nonNegativeInt(opts.devices ?? 2);
  const capUsd = opts.capUsd ?? DATAFORSEO_MONTHLY_CAP_USD;
  const tasksPerWeek = trackedKeywords * devices;
  const positionsUsd = estimateSerpTasksCost(tasksPerWeek * WEEKS_PER_MONTH);
  const metricsUsd = opts.includeMetrics === false ? 0 : metricsCost(trackedKeywords);
  const totalUsd = roundUsd(positionsUsd + metricsUsd);
  const percentOfCap = capUsd > 0 ? Math.round((totalUsd / capUsd) * 10_000) / 100 : totalUsd > 0 ? 100 : 0;
  return {
    trackedKeywords,
    devices,
    tasksPerWeek,
    weeksPerMonth: WEEKS_PER_MONTH,
    positionsUsd,
    metricsUsd,
    totalUsd,
    capUsd,
    withinCap: totalUsd <= capUsd,
    percentOfCap,
  };
}

// ─────────────────────────────────────────────────────────────
// Coût d'un AJOUT de mots-clés suivis
// ─────────────────────────────────────────────────────────────

/**
 * Ce qu'il faut savoir du budget pour annoncer le coût d'un ajout (lu par le serveur, voir `loadAddCostBudget`).
 * Mêmes champs que l'état du compteur de dépense, plus le nombre de mots-clés suivis de tous les sites (plafond global).
 */
export interface AddCostBudget {
  /** Identifiants DataForSEO renseignés : sinon l'ajout ne lance aucun relevé. */
  configured: boolean;
  capUsd: number;
  spentUsd: number;
  remainingUsd: number;
  /** Plafond du mois atteint : aucun relevé avant le mois suivant. */
  paused: boolean;
  /** Mots-clés suivis (TRACKED) de tous les sites non archivés, avant l'ajout. */
  trackedAllSites: number;
}

export interface AddCostEstimate {
  /** Nouveaux mots-clés suivis (ajoutés ou remis en suivi). */
  keywords: number;
  /** Appareils relevés (ordinateur et mobile). */
  devices: number;
  /** Relevés du premier passage (mots-clés x appareils). */
  tasks: number;
  /** Premier relevé des positions (top 100, file standard). */
  firstPositionsUsd: number;
  /** Premier rafraîchissement des métriques (volume, difficulté…), compté par prudence même si elles existent déjà. */
  firstMetricsUsd: number;
  /** Coût « maintenant » : premier relevé + premières métriques. */
  firstUsd: number;
  /** Coût mensuel de ces mots-clés (relevé chaque semaine + métriques une fois par mois). */
  monthlyUsd: number;
  capUsd: number;
  remainingUsd: number;
  configured: boolean;
  paused: boolean;
  /** Le coût « maintenant » dépasse ce qui reste sur le plafond du mois. */
  firstExceedsRemaining: boolean;
  /** Relevés du premier passage que le budget restant couvre (≤ tasks). */
  tasksWithinBudget: number;
  /** Coût mensuel de tous les mots-clés suivis (tous sites) après l'ajout. */
  monthlyAfterUsd: number;
  /** Ce coût mensuel dépasse le plafond. */
  monthlyAfterExceedsCap: boolean;
}

/**
 * Coût annoncé AVANT un ajout de `keywords` mots-clés suivis : le premier relevé lancé par la collecte (chaque mot-clé
 * suivi sans relevé de la semaine est relevé au passage suivant, sur chaque appareil), puis le coût mensuel.
 * Le premier relevé reste soumis au plafond (le client DataForSEO refuse toute tâche au-delà) : `tasksWithinBudget` dit
 * combien de relevés passeront ce mois-ci.
 */
export function estimateAddCost(keywords: number, budget: AddCostBudget, devices: number = RANK_DEVICES.length): AddCostEstimate {
  const n = nonNegativeInt(keywords);
  const d = nonNegativeInt(devices);
  const tasks = n * d;
  const firstPositionsUsd = estimateSerpTasksCost(tasks, RANK_DEPTH);
  const firstMetricsUsd = metricsCost(n);
  const firstUsd = roundUsd(firstPositionsUsd + firstMetricsUsd);
  const monthlyUsd = estimateMonthlyCost({ trackedKeywords: n, devices: d, capUsd: budget.capUsd }).totalUsd;
  const remainingUsd = roundUsd(Math.max(0, budget.remainingUsd));
  const unitUsd = estimateSerpTasksCost(1, RANK_DEPTH);
  const tasksWithinBudget = budget.paused ? 0 : Math.min(tasks, unitUsd > 0 ? Math.floor(roundUsd(remainingUsd / unitUsd) + 1e-9) : tasks);
  const after = estimateMonthlyCost({ trackedKeywords: nonNegativeInt(budget.trackedAllSites) + n, devices: d, capUsd: budget.capUsd });
  return {
    keywords: n,
    devices: d,
    tasks,
    firstPositionsUsd,
    firstMetricsUsd,
    firstUsd,
    monthlyUsd,
    capUsd: budget.capUsd,
    remainingUsd,
    configured: budget.configured,
    paused: budget.paused,
    firstExceedsRemaining: n > 0 && (budget.paused || firstUsd > remainingUsd),
    tasksWithinBudget,
    monthlyAfterUsd: after.totalUsd,
    monthlyAfterExceedsCap: n > 0 && !after.withinCap,
  };
}

// ─────────────────────────────────────────────────────────────
// Devis d'un relevé à la demande
// ─────────────────────────────────────────────────────────────

export interface BudgetDevisReleve {
  remainingUsd: number;
  paused: boolean;
  capUsd: number;
}

export interface DevisReleve {
  /** Tâches SERP : une par mot-clé et par appareil. */
  taches: number;
  /** Coût d'une tâche (file standard, top 100). */
  coutUnitaireUsd: number;
  coutTotalUsd: number;
  /** Tâches que le budget restant couvre (0 si pausé ; jamais plus que `taches`). */
  tachesDansLeBudget: number;
  /** Vrai si le budget restant ne couvre pas toutes les tâches, ou si le plafond du mois est atteint (pausé). */
  depasseLePlafond: boolean;
  budgetRestantUsd: number;
  capUsd: number;
}

/** Devis exact d'un relevé à la demande : fonction pure, mêmes règles de plafond que `requestOnDemandRanks` (tâche par tâche). */
export function estimerDevisReleve(opts: { motsCles: number; appareils: number; budget: BudgetDevisReleve }): DevisReleve {
  const taches = nonNegativeInt(opts.motsCles) * nonNegativeInt(opts.appareils);
  const coutUnitaireUsd = estimateSerpTasksCost(1, RANK_DEPTH);
  const budgetRestantUsd = roundUsd(Math.max(0, opts.budget.remainingUsd));
  const tachesDansLeBudget = opts.budget.paused ? 0 : Math.min(taches, coutUnitaireUsd > 0 ? Math.floor(roundUsd(budgetRestantUsd / coutUnitaireUsd) + 1e-9) : taches);
  return {
    taches,
    coutUnitaireUsd,
    coutTotalUsd: estimateSerpTasksCost(taches, RANK_DEPTH),
    tachesDansLeBudget,
    depasseLePlafond: opts.budget.paused || tachesDansLeBudget < taches,
    budgetRestantUsd,
    capUsd: opts.budget.capUsd,
  };
}
