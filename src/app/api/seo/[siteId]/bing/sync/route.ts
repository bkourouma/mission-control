import { apiHandler } from "@/lib/http";
import { syncBingSite } from "@/lib/seo/bing/sync";

export const dynamic = "force-dynamic";

/** Relance « maintenant » la collecte Bing Webmaster Tools d'un site (quelques secondes : sept lectures de l'API Bing). */
export const POST = apiHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/bing/sync">) => {
  const { siteId } = await ctx.params;
  const result = await syncBingSite(siteId);
  return Response.json(result);
});
