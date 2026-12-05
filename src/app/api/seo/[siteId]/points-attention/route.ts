import { apiHandler } from "@/lib/http";
import { computeInsights } from "@/lib/seo/insights/service";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Points d'attention du site : 0 à 6 constats triés par gravité, calculés depuis la base seulement (aucun appel payant).
 * Réponse : `{ insights }`. Site inconnu = 404.
 */
export const GET = apiHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/points-attention">) => {
  const { siteId } = await ctx.params;
  return Response.json({ insights: await computeInsights(siteId) }, { headers: NO_STORE });
});
