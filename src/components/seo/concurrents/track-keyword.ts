/**
 * Envoi d'un mot-clé de l'écart vers le suivi : même contrat que l'écran Positions (`POST /api/seo/{siteId}/mots-cles`,
 * réponse = rapport d'ajout). Les messages d'erreur du serveur (français) sont relayés ; seul un 405 donne le repli
 * « indisponible » (voir `keywordsErrorMessage`).
 */
import { keywordsErrorMessage } from "@/components/seo/positions/overview/keywords-api";
import { api } from "@/lib/api-client";
import type { AddReport } from "@/lib/seo/site-keywords";

export type TrackOutcome = "added" | "reactivated" | "alreadyTracked";

/** Corps JSON de la requête de suivi (fonction pure, testée). Espaces normalisés, casse conservée. */
export function buildTrackKeywordBody(query: string): { query: string } {
  return { query: query.replace(/\s+/g, " ").trim() };
}

/** Message affiché pour une erreur de suivi : celui du serveur ; 405 = fonction indisponible. */
export function trackKeywordErrorMessage(error: unknown): string {
  return keywordsErrorMessage(error);
}

/** Résultat du suivi d'après le rapport du serveur (ajouté, remis en suivi ou déjà suivi). */
export function trackOutcome(report: Partial<AddReport> | null | undefined): TrackOutcome {
  if (report?.alreadyTracked && !report.added && !report.reactivated) return "alreadyTracked";
  if (report?.reactivated && !report.added) return "reactivated";
  return "added";
}

/** Message de confirmation d'un suivi (« est maintenant suivi », « est remis en suivi », « est déjà suivi »). */
export function trackOutcomeMessage(keyword: string, outcome: TrackOutcome): string {
  if (outcome === "alreadyTracked") return `« ${keyword} » est déjà suivi.`;
  if (outcome === "reactivated") return `« ${keyword} » est remis en suivi.`;
  return `« ${keyword} » est maintenant suivi.`;
}

/** Ajoute le mot-clé au suivi ; lève une `Error` au message prêt à afficher ; renvoie le résultat (ajouté / remis / déjà suivi). */
export async function trackKeyword(siteId: string, query: string): Promise<TrackOutcome> {
  const body = buildTrackKeywordBody(query);
  if (!body.query) throw new Error("Le mot-clé est vide.");
  try {
    const report = await api<AddReport>(`/api/seo/${encodeURIComponent(siteId)}/mots-cles`, { method: "POST", body });
    return trackOutcome(report);
  } catch (error) {
    throw new Error(trackKeywordErrorMessage(error));
  }
}
