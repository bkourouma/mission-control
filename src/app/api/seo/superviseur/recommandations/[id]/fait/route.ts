import { markRecommendationDone } from "@/lib/seo/superviseur/executeurs/appliquer";
import { json, superviseurHandler } from "@/lib/seo/superviseur/executeurs/http";
import { toRecommendationDtoAvecSite } from "../../serialisation";

export const dynamic = "force-dynamic";

/**
 * « Marquer comme fait » : l'utilisateur a réalisé lui-même l'action (type « à faire vous-même »), ou termine à la main un brouillon
 * WordPress resté en cours. Passe la recommandation à « Terminée ». Aucun corps lu.
 *
 *  200 `{ ok, status, actionRunId, recommendation }` ; 404 introuvable ;
 *  409 type qui ne se marque pas à la main, statut refusé ou exécution encore en cours.
 */
export const POST = superviseurHandler(async (_req: Request, ctx: RouteContext<"/api/seo/superviseur/recommandations/[id]/fait">) => {
  const { id } = await ctx.params;
  const result = await markRecommendationDone(id);
  return json({ ok: true, status: result.recommendation.status, actionRunId: result.actionRunId, recommendation: await toRecommendationDtoAvecSite(result.recommendation) });
});
