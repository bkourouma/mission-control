import { apiHandler } from "@/lib/http";
import { TransitionRefusee } from "../statuts";
import { RecommendationIntrouvable, StatutModifieEntreTemps, ValeurRecommandationInvalide } from "../store";
import { ApplyError } from "./types";

/** Réponse JSON sans cache. */
export const json = (data: unknown, status = 200): Response => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Comme `apiHandler`, avec la traduction des refus du superviseur : `ApplyError` -> son code HTTP (404, 409, 422) et un corps
 * `{ ok:false, error, code, actionRunId }` ; erreurs du store -> 404 / 409. L'authentification est celle de toutes les routes SEO :
 * le garde d'entrée `src/proxy.ts` refuse (401) toute requête sans session.
 */
export function superviseurHandler<Args extends unknown[]>(fn: (...args: Args) => Promise<Response>) {
  return apiHandler(async (...args: Args): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (err) {
      if (err instanceof ApplyError) return json({ ok: false, error: err.message, code: err.code, actionRunId: err.actionRunId }, err.httpStatus);
      if (err instanceof RecommendationIntrouvable) return json({ ok: false, error: "Recommandation introuvable.", code: "INTROUVABLE" }, 404);
      if (err instanceof StatutModifieEntreTemps) return json({ ok: false, error: err.message, code: "DEJA_EN_COURS" }, 409);
      if (err instanceof TransitionRefusee) return json({ ok: false, error: err.message, code: "STATUT_REFUSE" }, 409);
      if (err instanceof ValeurRecommandationInvalide) return json({ ok: false, error: err.message, code: "INVALIDE" }, 422);
      throw err;
    }
  });
}
