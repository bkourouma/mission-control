import { visibilityHandler } from "@/lib/seo/ai-visibility/route-kit";
import { getResultDetail } from "@/lib/seo/ai-visibility/service";
import { json } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";

/** Détail d'une réponse : `VisibilityResultDetailDto`. Refus : 404 site ou réponse inconnus (une réponse d'un autre site est inconnue). */
export const GET = visibilityHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/visibilite-ia/reponses/[resultId]">) => {
  const { siteId, resultId } = await ctx.params;
  return json(await getResultDetail(siteId, resultId));
});
