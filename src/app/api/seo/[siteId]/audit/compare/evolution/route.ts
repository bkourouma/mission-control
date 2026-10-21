import { apiHandler } from "@/lib/http";
import { scoreEvolution } from "@/lib/seo/audit/compare";
import { intParam, jsonNoStore } from "@/lib/seo/audit/score-route";

export const dynamic = "force-dynamic";

/** Évolution du score de santé (`?jours=90`, de 1 à 730), du plus ancien au plus récent. */
export const GET = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/audit/compare/evolution">) => {
  const { siteId } = await ctx.params;
  return jsonNoStore(await scoreEvolution(siteId, { days: intParam(new URL(req.url).searchParams, "jours", { min: 1, max: 730 }) }));
});
