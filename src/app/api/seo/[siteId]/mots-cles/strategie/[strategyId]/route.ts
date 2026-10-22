import { jsonNoStore, keywordRoute, loadKeywordSite } from "@/lib/seo/keywords-research/route-helpers";
import { getKeywordEngine } from "@/lib/seo/keywords-research/service-default";
import { getStrategyState } from "@/lib/seo/keywords-research/strategy-run";

export const dynamic = "force-dynamic";

/**
 * État d'une stratégie de contenu : `{ strategy, progress, resumable }`.
 * `progress` (phase, phrase française, étapes faites sur total) est déduite du cache du moteur ; `resumable` est vrai si la
 * stratégie a échoué ou si plus rien ne tourne alors qu'elle est « en cours » (redémarrage du serveur).
 * Lecture seule : ne facture jamais et ne relance jamais rien (la reprise passe par `POST strategie`, action `resume`).
 * Refus : 404 site inconnu, ou stratégie inconnue ou d'un autre site.
 */
export const GET = keywordRoute(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/mots-cles/strategie/[strategyId]">) => {
  const { siteId, strategyId } = await ctx.params;
  const site = await loadKeywordSite(siteId);
  return jsonNoStore(await getStrategyState({ engine: getKeywordEngine() }, site.id, strategyId));
});
