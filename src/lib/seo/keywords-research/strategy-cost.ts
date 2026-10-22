/**
 * Stratégie de contenu : devis du plan complet.
 *
 * Module PUR. Différence avec `estimateStrategyCost` (cost.ts) : celui-ci ne compte que les relevés des graines. Le vrai
 * plan d'une stratégie est :
 *  1. par graine, UNE recherche d'idées en mode « large » (limite `STRATEGY_IDEAS_LIMIT`, la même que l'écran « Idées »
 *     pour partager le cache) ;
 *  2. les `STRATEGY_IDEAS_PER_SEED` meilleures idées par volume de chaque graine, plus la graine elle-même (doublons entre
 *     graines retirés), reçoivent chacune un relevé des 10 premiers résultats de niveau « urls » (sans trafic des pages) ;
 *  3. la fiche chiffrée (`overview`) de chaque graine complète les volumes manquants.
 */
import { roundUsd } from "@/lib/dataforseo/config";
import { IDEAS_DEFAULT_LIMIT, estimateIdeasCost, estimateKeywordOverviewCost, estimateSerpTop10Cost } from "./cost";
import { MAX_SEEDS, normalizeKeyword, type KeywordIdea } from "./types";

/** Meilleures idées (par volume) relevées pour chaque graine, graine non comprise. */
export const STRATEGY_IDEAS_PER_SEED = 15;
/** Limite de la recherche d'idées d'une graine : celle de l'écran « Idées » (cache partagé). */
export const STRATEGY_IDEAS_LIMIT = IDEAS_DEFAULT_LIMIT;

export type PlanIdea = Pick<KeywordIdea, "keyword" | "volume">;

/**
 * Mots-clés relevés par le plan : les graines d'abord (dans l'ordre), puis pour chaque graine ses `STRATEGY_IDEAS_PER_SEED`
 * meilleures idées par volume (inconnu en dernier, puis ordre alphabétique) qui ne sont pas déjà au plan. Sans doublon,
 * plafonné à `graines * (STRATEGY_IDEAS_PER_SEED + 1)`. `ideasBySeed` est indexé par graine normalisée.
 */
export function strategyPlanKeywords(seeds: readonly string[], ideasBySeed: Readonly<Record<string, readonly PlanIdea[]>>): string[] {
  const planned: string[] = [];
  const seen = new Set<string>();
  const add = (keyword: string) => {
    if (keyword && !seen.has(keyword)) {
      seen.add(keyword);
      planned.push(keyword);
    }
  };
  const normalizedSeeds = [...new Set(seeds.map(normalizeKeyword).filter(Boolean))];
  for (const seed of normalizedSeeds) add(seed);
  for (const seed of normalizedSeeds) {
    const candidates = new Map<string, number | null>();
    for (const idea of ideasBySeed[seed] ?? []) {
      const keyword = normalizeKeyword(idea.keyword);
      if (!keyword) continue;
      const volume = typeof idea.volume === "number" && Number.isFinite(idea.volume) ? idea.volume : null;
      const known = candidates.get(keyword);
      if (known === undefined || (volume ?? -1) > (known ?? -1)) candidates.set(keyword, volume);
    }
    const ranked = [...candidates.entries()]
      .filter(([keyword]) => !seen.has(keyword))
      .sort(([ka, va], [kb, vb]) => (va === vb ? (ka < kb ? -1 : ka > kb ? 1 : 0) : va === null ? 1 : vb === null ? -1 : vb - va));
    for (const [keyword] of ranked.slice(0, STRATEGY_IDEAS_PER_SEED)) add(keyword);
  }
  return planned.slice(0, normalizedSeeds.length * (STRATEGY_IDEAS_PER_SEED + 1));
}

export interface StrategyRunCost {
  usd: number;
  parts: { label: string; usd: number }[];
}

/** Cas le pire d'une stratégie de `seedCount` graines (0 à 5), tout hors cache : idées, relevés, fiches des graines. */
export function estimateStrategyRunCost(seedCount: number): StrategyRunCost {
  const seeds = Number.isFinite(seedCount) ? Math.min(MAX_SEEDS, Math.max(0, Math.floor(seedCount))) : 0;
  if (seeds === 0) return { usd: 0, parts: [] };
  const serpCount = seeds * (STRATEGY_IDEAS_PER_SEED + 1);
  const parts = [
    { label: `Recherche d'idées (${seeds} mot${seeds > 1 ? "s" : ""}-clé${seeds > 1 ? "s" : ""} de départ)`, usd: roundUsd(seeds * estimateIdeasCost("broad", STRATEGY_IDEAS_LIMIT).usd) },
    { label: `Dix premiers résultats (${serpCount} mots-clés)`, usd: roundUsd(serpCount * estimateSerpTop10Cost().usd) },
    { label: `Fiches chiffrées des mots-clés de départ (${seeds})`, usd: roundUsd(seeds * estimateKeywordOverviewCost(1).usd) },
  ];
  return { usd: roundUsd(parts.reduce((sum, p) => sum + p.usd, 0)), parts };
}
