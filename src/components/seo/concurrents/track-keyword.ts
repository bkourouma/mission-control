/**
 * Envoi d'un mot-clé de l'écart vers le suivi. La route `POST /api/seo/{siteId}/mots-cles` est écrite par un autre lot :
 * l'appel est isolé ici pour être ajusté en un seul endroit.
 */
import { api, ApiError } from "@/lib/api-client";

export const TRACK_UNAVAILABLE_MESSAGE = "Le suivi des mots-clés n'est pas encore disponible.";

/** Corps JSON de la requête de suivi (fonction pure, testée). Espaces normalisés, casse conservée. */
export function buildTrackKeywordBody(query: string): { query: string } {
  return { query: query.replace(/\s+/g, " ").trim() };
}

/** Message affiché pour une erreur de suivi : 404/405 = route pas encore là ; sinon message du serveur. */
export function trackKeywordErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 404 || error.status === 405) return TRACK_UNAVAILABLE_MESSAGE;
    return error.message;
  }
  return error instanceof Error && error.message ? error.message : "Le mot-clé n'a pas pu être ajouté au suivi.";
}

/** Ajoute le mot-clé au suivi ; lève une `Error` au message prêt à afficher. */
export async function trackKeyword(siteId: string, query: string): Promise<void> {
  const body = buildTrackKeywordBody(query);
  if (!body.query) throw new Error("Le mot-clé est vide.");
  try {
    await api<unknown>(`/api/seo/${encodeURIComponent(siteId)}/mots-cles`, { method: "POST", body });
  } catch (error) {
    throw new Error(trackKeywordErrorMessage(error));
  }
}
