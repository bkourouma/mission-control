import { auditGapRule, brandDropRule, ctrDropRule, INSIGHTS_MAX, missingSourcesRule, top10ExitRule, topNoClickRule } from "./rules";
import type { Insight, InsightCandidate, InsightSeverity, InsightsInput } from "./types";

const RANK: Record<InsightSeverity, number> = { critical: 0, warning: 1, info: 2 };

/** Tri par gravité puis par ampleur décroissante ; au plus `INSIGHTS_MAX` constats ; `magnitude` retirée. */
export function sortAndCap(candidates: InsightCandidate[], max = INSIGHTS_MAX): Insight[] {
  return [...candidates]
    .sort((a, b) => RANK[a.severity] - RANK[b.severity] || b.magnitude - a.magnitude || a.id.localeCompare(b.id))
    .slice(0, max)
    .map((c) => {
      const { magnitude, ...insight } = c;
      void magnitude;
      return insight;
    });
}

/** Applique toutes les règles aux agrégats et renvoie les constats triés (peut être vide). */
export function buildInsights(input: InsightsInput): Insight[] {
  const found = [
    brandDropRule(input.brand, input.links),
    topNoClickRule(input.topNoClick, input.links),
    ctrDropRule(input.siteTotals, input.links),
    top10ExitRule(input.pageExits, input.keywordExits, input.links),
    auditGapRule(input.audit, input.links),
    missingSourcesRule(input.sources, input.links),
  ].filter((c): c is InsightCandidate => c !== null);
  return sortAndCap(found);
}
