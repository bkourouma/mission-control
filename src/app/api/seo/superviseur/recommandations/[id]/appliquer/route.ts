import { applyRecommendation } from "@/lib/seo/superviseur/executeurs/appliquer";
import { json, superviseurHandler } from "@/lib/seo/superviseur/executeurs/http";
import { toRecommendationDtoAvecSite } from "../../serialisation";

export const dynamic = "force-dynamic";

/**
 * « Appliquer » une recommandation du superviseur SEO : approuve puis exécute selon son type (modification du code, brouillon
 * WordPress, relevé automatique, marche à suivre). Aucun corps lu. L'authentification est celle des routes SEO (garde `src/proxy.ts`).
 *
 *  200 `{ ok, status, actionRunId, recommendation }` : `status` est le statut au moment de la réponse (IN_PROGRESS pour un brouillon
 *      WordPress, qui se poursuit en tâche de fond ; DONE pour un relevé mis en file ; IN_PROGRESS pour une pull request en préparation)
 *  404 recommandation introuvable ; 409 déjà en cours ou statut refusé ;
 *  422 prérequis manquant (dépôt ou WordPress non relié, site archivé) ou plafond atteint (la recommandation reste « Approuvée »).
 */
export const POST = superviseurHandler(async (_req: Request, ctx: RouteContext<"/api/seo/superviseur/recommandations/[id]/appliquer">) => {
  const { id } = await ctx.params;
  const result = await applyRecommendation(id);
  return json({ ok: true, status: result.status, actionRunId: result.actionRunId, recommendation: await toRecommendationDtoAvecSite(result.recommendation) });
});
