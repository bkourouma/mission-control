import { prisma } from "@/lib/db";
import {
  buildEffectsBilan,
  type ActionOutcomesInput,
  type EffectsBilan,
  type OutcomeRowInput,
} from "./effets-bilan";

/** Nombre maximal d'actions appliquées lues pour un site (les plus récentes). */
export const BILAN_MAX_ACTIONS = 150;

const iso = (date: Date | null): string | null => (date ? date.toISOString() : null);

/**
 * Lecture bornée du bilan d'un site : les lignes SeoOutcome des actions appliquées (la colonne `snapshot`, volumineuse,
 * n'est jamais lue) et leurs recommandations, puis calcul par les fonctions pures. Aucune écriture, aucun appel externe.
 */
export async function loadEffectsBilan(siteId: string): Promise<EffectsBilan> {
  const recent = await prisma.seoOutcome.findMany({
    where: { siteId, horizonDays: { gt: 0 } },
    select: { recommendationId: true },
    orderBy: { createdAt: "desc" },
    take: BILAN_MAX_ACTIONS * 3,
  });
  const ids = [...new Set(recent.map((row) => row.recommendationId))].slice(0, BILAN_MAX_ACTIONS);
  if (!ids.length) return { actions: [], summary: [] };

  const [rows, recommendations] = await Promise.all([
    prisma.seoOutcome.findMany({
      where: { siteId, recommendationId: { in: ids } },
      select: {
        recommendationId: true,
        horizonDays: true,
        state: true,
        dueAt: true,
        measuredAt: true,
        appliedAt: true,
        assessment: true,
      },
    }),
    prisma.seoRecommendation.findMany({
      where: { siteId, id: { in: ids } },
      select: { id: true, title: true, kind: true, pageUrl: true, status: true },
    }),
  ]);

  const byRec = new Map<string, OutcomeRowInput[]>();
  for (const row of rows) {
    const list = byRec.get(row.recommendationId) ?? [];
    list.push({
      horizonDays: row.horizonDays,
      state: row.state,
      dueAt: iso(row.dueAt),
      measuredAt: iso(row.measuredAt),
      appliedAt: iso(row.appliedAt),
      assessment: row.assessment,
    });
    byRec.set(row.recommendationId, list);
  }
  const inputs: ActionOutcomesInput[] = recommendations
    .map((rec) => ({
      recommendationId: rec.id,
      title: rec.title,
      kind: rec.kind,
      pageUrl: rec.pageUrl,
      outcomes: byRec.get(rec.id) ?? [],
    }));
  // Ordre : les actions les plus récemment appliquées d'abord (ordre des identifiants lus plus haut).
  const order = new Map(ids.map((id, index) => [id, index]));
  inputs.sort((a, b) => (order.get(a.recommendationId) ?? 0) - (order.get(b.recommendationId) ?? 0));
  return buildEffectsBilan(inputs);
}
