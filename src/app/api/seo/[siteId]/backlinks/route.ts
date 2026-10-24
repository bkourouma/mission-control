import { defaultBacklinksDeps } from "@/lib/seo/backlinks/deps";
import { getOverview } from "@/lib/seo/backlinks/service";
import { jsonNoStore, keywordRoute, loadKeywordSite } from "@/lib/seo/keywords-research/route-helpers";

export const dynamic = "force-dynamic";

/** Aperçu Backlinks du site : instantanés, évolution, devis d'un relevé. Ne lance JAMAIS d'appel DataForSEO. */
export const GET = keywordRoute(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/backlinks">) => {
  const { siteId } = await ctx.params;
  const site = await loadKeywordSite(siteId);
  return jsonNoStore(await getOverview(defaultBacklinksDeps(), site));
});
