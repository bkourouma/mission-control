import type { RecommendationChangeDto } from "@/components/seo/superviseur/types";
import { reopenRecommendation } from "@/lib/seo/superviseur/store";
import { recommandationHandler } from "../../erreurs";
import { toRecommendationDtoAvecSite } from "../../serialisation";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/** Rouvre une recommandation rejetée (→ PROPOSED). 409 si la transition n'est pas permise. */
export const POST = recommandationHandler(async (_req: Request, ctx: RouteContext<"/api/seo/superviseur/recommandations/[id]/rouvrir">) => {
  const { id } = await ctx.params;
  const recommendation = await reopenRecommendation(id);
  const body: RecommendationChangeDto = { recommendation: await toRecommendationDtoAvecSite(recommendation) };
  return Response.json(body, { headers: NO_STORE });
});
