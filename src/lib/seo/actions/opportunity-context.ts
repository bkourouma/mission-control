/**
 * Lecture, UNE fois par site, de ce dont le score d'opportunité a besoin : objectifs métier actifs et courbe de CTR du site.
 * Ne lève jamais d'exception : en cas de problème de lecture, on retombe sur le contexte vide (valeur 1, courbe par défaut).
 */
import { prisma } from "@/lib/db";
import {
  EMPTY_OPPORTUNITY_CONTEXT,
  computeOpportunity,
  parseCtrCurve,
  ruleOfDedupKey,
  type OpportunityContext,
} from "@/lib/seo/actions/opportunity";
import { parseIdeaRationale, type OpportunityBreakdown } from "@/lib/seo/actions/types";

export async function loadOpportunityContext(siteId: string): Promise<OpportunityContext> {
  try {
    const [goals, curve] = await Promise.all([
      prisma.seoBusinessGoal.findMany({
        where: { siteId, enabled: true },
        select: { enabled: true, valuePerResult: true, currency: true, pagePath: true },
      }),
      prisma.seoCtrCurve.findUnique({ where: { siteId_device: { siteId, device: "all" } }, select: { points: true } }),
    ]);
    return { goals, curve: parseCtrCurve(curve?.points) };
  } catch {
    return EMPTY_OPPORTUNITY_CONTEXT;
  }
}

/** Décomposition du score d'une idée stockée (règle lue dans la clé de dédoublonnage, justification relue en base). */
export function breakdownOfRow(
  row: { dedupKey: string; page: string | null; rationale: string },
  ctx: OpportunityContext,
): OpportunityBreakdown {
  return computeOpportunity({ rule: ruleOfDedupKey(row.dedupKey), page: row.page, rationale: parseIdeaRationale(row.rationale) }, ctx);
}
