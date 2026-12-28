/** Logique pure du bandeau « Recalcul en cours ». */

/** Intervalle d'interrogation. */
export const RECALC_POLL_MS = 5000;
/** Arrêt de sécurité : 3 minutes. */
export const RECALC_MAX_MS = 3 * 60 * 1000;

export const RECALC_MESSAGE = "Recalcul de l'audit en cours : les chiffres vont se mettre à jour dans quelques secondes.";
export const RECALC_TIMEOUT_MESSAGE = "Le recalcul est confié au service de traitement en arrière-plan ; s'il ne se termine pas, prévenez votre prestataire technique.";
export const RECALC_DONE_TOAST = "Chiffres mis à jour";

/** Texte du bandeau selon que l'arrêt de sécurité est atteint ou non. */
export function recalcBannerText(timedOut: boolean): string {
  return timedOut ? RECALC_TIMEOUT_MESSAGE : RECALC_MESSAGE;
}

/** Décision après une lecture : on poursuit tant que le serveur recalcule. */
export function recalcDecision(recalculating: boolean): "continue" | "stop" {
  return recalculating ? "continue" : "stop";
}
