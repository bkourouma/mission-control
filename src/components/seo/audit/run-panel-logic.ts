import type { AuditRunApi } from "./api";
import { isRunActive } from "./runs-logic";

/** Logique pure du panneau « Lancer un audit » (aucun accès réseau ni DOM). */

/** Intervalle d'interrogation d'un audit actif. */
export const RUN_POLL_MS = 3000;
/** Arrêt de sécurité : on cesse de suivre un audit après 2 h. */
export const RUN_WATCH_MAX_MS = 2 * 60 * 60 * 1000;

export const MESSAGE_ARCHIVED = "Ce site est archivé : aucun audit ne peut être lancé.";
export const MESSAGE_ALREADY_RUNNING = "Un audit est déjà en cours ou en attente pour ce site.";
export const MESSAGE_STARTED = "Audit lancé";
export const MESSAGE_ACTIVE_HINT = "Un audit est en cours : suivez sa progression ci-dessous.";
export const MESSAGE_WATCH_TIMEOUT = "Le suivi automatique s'est arrêté après deux heures. Rechargez la page pour connaître l'état de l'audit.";

export type StartButtonState = { disabled: boolean; label: string; hint: string | null };

/** État du bouton principal : désactivé et expliqué si le site est archivé ou si un audit est actif. */
export function startButtonState(input: { archived: boolean; active: boolean; starting: boolean }): StartButtonState {
  if (input.archived) return { disabled: true, label: "Lancer un audit", hint: MESSAGE_ARCHIVED };
  if (input.active) return { disabled: true, label: "Lancer un audit", hint: MESSAGE_ACTIVE_HINT };
  if (input.starting) return { disabled: true, label: "Lancement…", hint: null };
  return { disabled: false, label: "Lancer un audit", hint: null };
}

export type EndToast = { kind: "success" | "error" | "info"; text: string };

/** Notification de fin d'audit ; null tant que l'audit est en file ou en cours. */
export function endToast(run: AuditRunApi): EndToast | null {
  switch (run.status) {
    case "SUCCESS":
      return { kind: "success", text: "Audit terminé" };
    case "FAILED":
      return { kind: "error", text: `L'audit a échoué : ${run.error?.trim() || "cause inconnue"}` };
    case "CANCELED":
      return { kind: "info", text: "Audit annulé" };
    default:
      return null;
  }
}

/** Décision après une interrogation : on poursuit tant que l'audit est actif. */
export function pollDecision(run: AuditRunApi): "continue" | "stop" {
  return isRunActive(run.status) ? "continue" : "stop";
}

/** Date et heure en français (fuseau UTC = heure d'Abidjan) : « 21 octobre 2026 à 02:05 ». */
export function formatRunDate(iso: string | null): string | null {
  if (!iso) return null;
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return null;
  const date = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(t);
  const heure = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" }).format(t);
  return `${date} à ${heure}`;
}

export type LastFailureView = { error: string; dateText: string | null };

/** Dernier échec à signaler : seul le statut FAILED compte (un audit annulé n'est pas un échec). */
export function lastFailureView(lastRun: AuditRunApi | null): LastFailureView | null {
  if (!lastRun || lastRun.status !== "FAILED") return null;
  return { error: lastRun.error?.trim() || "Cause non précisée.", dateText: formatRunDate(lastRun.finishedAt ?? lastRun.startedAt ?? lastRun.queuedAt) };
}

/** Note sur les pages dont le HTML a été lu en partie ; null si aucune. */
export function truncatedNote(count: number): string | null {
  const n = Math.round(count);
  if (!Number.isFinite(n) || n <= 0) return null;
  return `${new Intl.NumberFormat("fr-FR").format(n)} ${n > 1 ? "pages ont" : "page a"} un HTML plus long que la limite lue par le robot : leur contenu est analysé en partie.`;
}

export const TRUNCATED_HELP =
  "Le robot lit un nombre limité d'octets par page. Au-delà, le HTML est coupé : les éléments situés après la coupure (liens, données structurées, texte) peuvent ne pas être pris en compte.";
