import type { RecommendationDetailDto } from "@/components/seo/superviseur/types";
import { lireAuteurFusion } from "@/lib/seo/superviseur/fusion-auteur";
import { listActionRuns } from "@/lib/seo/superviseur/journal";
import { getRecommendation, RecommendationIntrouvable } from "@/lib/seo/superviseur/store";
import { recommandationHandler } from "../erreurs";
import { toActionRunDto, toFusionDto, toRecommendationDtoAvecSite } from "../serialisation";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/** Détail d'une recommandation et journal de ses exécutions. 404 si elle n'existe pas. */
export const GET = recommandationHandler(async (_req: Request, ctx: RouteContext<"/api/seo/superviseur/recommandations/[id]">) => {
  const { id } = await ctx.params;
  const recommendation = await getRecommendation(id);
  if (!recommendation) throw new RecommendationIntrouvable(id);
  const runs = await listActionRuns(id);
  const fusion = toFusionDto(await lireAuteurFusion(id));
  const body: RecommendationDetailDto = { recommendation: await toRecommendationDtoAvecSite(recommendation), runs: runs.map(toActionRunDto), fusion };
  return Response.json(body, { headers: NO_STORE });
});
