/**
 * Coût du nombre de mots-clés par page (`ranked_keywords`), que `cost.ts` ne compte pas : une requête Labs
 * d'UN seul résultat par page (la valeur utile est `total_count`).
 *
 * Module PUR. Au plus `RANKED_COUNT_MAX_PAGES` pages sont comptées pour une fiche (les 10 premiers résultats).
 */
import { estimateLabsCost, roundUsd } from "@/lib/dataforseo/config";
import type { CostEstimate, CostLine } from "./cost";

export const RANKED_COUNT_ENDPOINT = "/dataforseo_labs/google/ranked_keywords/live";

/** Pages comptées au plus pour une fiche. */
export const RANKED_COUNT_MAX_PAGES = 10;

/** Ligne de détail propre à ce module (`LabsCallId` de cost.ts ne contient pas « ranked_keywords »). */
export interface RankedCostLine extends Omit<CostLine, "id"> {
  id: "ranked_keywords";
}

export interface RankedCostEstimate extends Omit<CostEstimate, "calls"> {
  calls: RankedCostLine[];
}

/** Nombre de mots-clés de `pageCount` pages : une requête d'un résultat par page, 10 pages au plus. */
export function estimateRankedCountCost(pageCount: number): RankedCostEstimate {
  const safe = Number.isFinite(pageCount) ? Math.max(0, Math.floor(pageCount)) : 0;
  const count = Math.min(RANKED_COUNT_MAX_PAGES, safe);
  if (count === 0) return { usd: 0, calls: [] };
  const usd = roundUsd(count * estimateLabsCost(1));
  return { usd, calls: [{ id: "ranked_keywords", count, usd }] };
}
