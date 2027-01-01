/**
 * Textes PURS du panneau « Pourquoi ça n'avance pas ? » et de la ligne d'attente des cartes. Aucun accès réseau ni React.
 * Convention de casse : tous les libellés commencent par une majuscule (« En attente : ... », « À faire à la main »), car chacun
 * est rendu seul sur sa ligne, à côté d'une icône ; la partie après les deux-points reprend le libellé court du serveur tel quel.
 */
import type { AttenteDto, WaitAuthDto, WaitQueueDto } from "@/lib/seo/superviseur/attente";
import { ageLabel } from "./logic";
import { messageLisible } from "./messages-lisibles";
import type { RecommendationDto } from "./types";

export const MANUAL_LABEL = "À faire à la main";

/** « 3 runs », « 1 run » : accord simple. */
const plural = (n: number, one: string, many: string): string => `${n} ${n > 1 ? many : one}`;

/** Message du serveur sans nom de réglage ni commande (voir messages-lisibles.ts). */
export const plainMessage = messageLisible;

/** Âge sans le « il y a » (« 3 h », « à l'instant » reste tel quel) pour les phrases « depuis ... ». */
export function sinceLabel(iso: string | null | undefined, now?: Date): string {
  const age = ageLabel(iso, now);
  if (age === "—") return "une date inconnue";
  if (age === "à l'instant") return "quelques instants";
  return age.replace(/^il y a /, "");
}

/** Libellé de la ligne d'une carte : action manuelle, ou raison d'attente d'une recommandation approuvée ; null sinon. */
export function rowWaitLabel(rec: Pick<RecommendationDto, "id" | "status" | "kind">, attente: AttenteDto | null): string | null {
  if (rec.kind === "EXTERNAL_MANUAL" && (rec.status === "PROPOSED" || rec.status === "APPROVED" || rec.status === "IN_PROGRESS")) return MANUAL_LABEL;
  if (rec.status !== "APPROVED") return null;
  if (!attente) return "En attente : raison indisponible";
  const reason = attente.byRecommendation[rec.id];
  return reason ? `En attente : ${reason.label}` : "En attente : raison non déterminée";
}

/** Phrase sur la file des runs Claude. */
export function queueLine(queue: WaitQueueDto, now?: Date): string {
  const running = queue.running > 0 ? ` ${plural(queue.running, "tâche Claude est en cours", "tâches Claude sont en cours")}.` : "";
  if (queue.queued <= 0) return `Aucune tâche Claude en file d'attente.${running}`;
  const oldest = queue.oldestQueuedAt ? `, le plus ancien depuis ${sinceLabel(queue.oldestQueuedAt, now)}` : "";
  return `${plural(queue.queued, "tâche Claude", "tâches Claude")} en file${oldest.replace("le plus ancien", "la plus ancienne")}.${running}`;
}

/** Phrase sur le mode d'authentification de l'IA, vu depuis le dashboard (le conteneur du serveur peut différer). */
export function authLine(auth: WaitAuthDto | null): string {
  if (!auth) return "IA : mode d'authentification indisponible.";
  if (auth.blocked) {
    return auth.mode === "SUBSCRIPTION"
      ? `IA : ${auth.modeLabel}, ${auth.subscriptionReady ? "jeton configuré" : "jeton non configuré"} : aucune tâche IA n'est lancée automatiquement.`
      : `IA : ${auth.modeLabel} : aucune tâche IA n'est lancée automatiquement.`;
  }
  if (auth.mode === "API") return `IA : ${auth.modeLabel} (le mode abonnement n'est pas requis).`;
  return `IA : ${auth.modeLabel}, ${auth.subscriptionReady ? "jeton configuré" : "jeton non configuré"} (tel que vu par le tableau de bord).`;
}

/** « la plus ancienne depuis 3 jours » (ou chaîne vide sans date). */
export function oldestLine(iso: string | null | undefined, now?: Date): string {
  if (!iso) return "";
  return `la plus ancienne depuis ${sinceLabel(iso, now)}`;
}
