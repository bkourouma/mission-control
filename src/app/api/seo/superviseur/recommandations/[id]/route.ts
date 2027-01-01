import type { RecommendationDetailDto } from "@/components/seo/superviseur/types";
import {
  evaluateRecommendationPublicationGate,
  PR_GATE_STATUSES,
} from "@/lib/seo/publication/recommendation-gate";
import { lireAuteurFusion } from "@/lib/seo/superviseur/fusion-auteur";
import { listActionRuns } from "@/lib/seo/superviseur/journal";
import { getRecommendation, RecommendationIntrouvable } from "@/lib/seo/superviseur/store";
import { recommandationHandler } from "../erreurs";
import { toActionRunDto, toFusionDto, toRecommendationDtoAvecSite, withPublicationGate } from "../serialisation";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/** Détail d'une recommandation et journal de ses exécutions. 404 si elle n'existe pas. */
export const GET = recommandationHandler(async (_req: Request, ctx: RouteContext<"/api/seo/superviseur/recommandations/[id]">) => {
  const { id } = await ctx.params;
  const recommendation = await getRecommendation(id);
  if (!recommendation) throw new RecommendationIntrouvable(id);
  const [runs, auteur, baseDto, gate] = await Promise.all([
    listActionRuns(id),
    lireAuteurFusion(id),
    toRecommendationDtoAvecSite(recommendation),
    recommendation.kind === "CODE" &&
    Boolean(recommendation.pageUrl?.trim()) &&
    PR_GATE_STATUSES.includes(recommendation.status)
      ? evaluateRecommendationPublicationGate(recommendation).catch(() => null)
      : Promise.resolve(null),
  ]);
  const fusion = toFusionDto(auteur);
  const body: RecommendationDetailDto = {
    recommendation: withPublicationGate(baseDto, gate),
    runs: runs.map(toActionRunDto),
    fusion,
  };
  return Response.json(body, { headers: NO_STORE });
});
