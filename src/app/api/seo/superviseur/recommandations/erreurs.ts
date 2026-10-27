import { apiHandler, HttpError } from "@/lib/http";
import { TransitionRefusee } from "@/lib/seo/superviseur/statuts";
import { RecommendationIntrouvable, StatutModifieEntreTemps, ValeurRecommandationInvalide } from "@/lib/seo/superviseur/store";

/**
 * Convertit une erreur du store du superviseur en HttpError (message en français, sans donnée sensible) :
 * introuvable → 404, statut modifié entre-temps ou transition refusée → 409, valeur invalide → 400.
 * Toute autre erreur est renvoyée telle quelle (apiHandler en fait une 500 générique).
 */
export function versHttpError(err: unknown): unknown {
  if (err instanceof RecommendationIntrouvable) return new HttpError(404, "Recommandation introuvable.");
  if (err instanceof StatutModifieEntreTemps) return new HttpError(409, err.message);
  if (err instanceof TransitionRefusee) return new HttpError(409, err.message);
  if (err instanceof ValeurRecommandationInvalide) return new HttpError(400, err.message);
  return err;
}

/** `apiHandler` + correspondance des erreurs du store (voir `versHttpError`). */
export function recommandationHandler<Args extends unknown[]>(fn: (...args: Args) => Promise<Response>) {
  return apiHandler(async (...args: Args) => {
    try {
      return await fn(...args);
    } catch (err) {
      throw versHttpError(err);
    }
  });
}
