import { isCompetitorHistoryAutoEnabled, loadCompetitorHistory } from "@/lib/seo/competitors-history";
import { jsonNoStore, keywordRoute, loadKeywordSite } from "@/lib/seo/keywords-research/route-helpers";

export const dynamic = "force-dynamic";

/**
 * Historique mensuel des concurrents : un instantané par domaine et par mois (trafic estimé, mots-clés classés, top 3 et
 * top 10, autorité, domaines référents). Lecture seule, aucun appel DataForSEO. Le site vient en premier, puis ses
 * concurrents suivis ; `autoRefresh` dit si le relevé mensuel automatique (payant) est activé ; `hasTrend` n'est vrai qu'à partir de deux mois relevés. 404 si le site est inconnu.
 */
export const GET = keywordRoute(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/concurrents/historique">) => {
  const { siteId } = await ctx.params;
  await loadKeywordSite(siteId);
  const history = await loadCompetitorHistory(siteId);
  // Le site a pu disparaître entre les deux lectures : même réponse qu'un site inconnu.
  if (!history) return jsonNoStore({ error: "Site introuvable." }, 404);
  return jsonNoStore({ ...history, autoRefresh: isCompetitorHistoryAutoEnabled() });
});
