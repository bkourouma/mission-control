/**
 * Logique pure de la zone de saisie de la discussion : blocages et leur message, validité de l'envoi, action d'une touche,
 * hauteur du champ. Aucun React.
 */
import { CHAT_LIMITS } from "@/lib/seo/chat/types";
import type { ChatEtatDto } from "./chat-types";
import { LIBELLES } from "./chat-libelles";

export type BlocageSaisie = "flux" | "confirmation" | "sans_conversation" | "non_configure" | "plafond" | null;

/** Libellés propres à la saisie qui ne figurent pas dans `LIBELLES`. */
export const LIBELLES_SAISIE = {
  arreterAria: "Arrêter la réponse du superviseur",
  envoyerAria: "Envoyer le message",
  compteurRestant: (restant: number) => `${restant}\u00a0caractère${Math.abs(restant) > 1 ? "s" : ""} restant${Math.abs(restant) > 1 ? "s" : ""}`,
  compteurDepasse: (exces: number) => `${exces}\u00a0caractère${exces > 1 ? "s" : ""} en trop`,
} as const;

/**
 * Raison pour laquelle l'écriture est bloquée. Priorité : pas de conversation, IA non configurée, plafond atteint,
 * confirmation en attente, flux en cours. Un état de budget inconnu (`etat` absent) ne bloque pas.
 */
export function blocageSaisie(args: {
  raisonFil: "flux" | "confirmation" | null;
  conversationId: string | null;
  etat?: ChatEtatDto;
}): BlocageSaisie {
  if (!args.conversationId) return "sans_conversation";
  if (args.etat?.configure === false) return "non_configure";
  if (args.etat?.plafondAtteint) return "plafond";
  if (args.raisonFil === "confirmation") return "confirmation";
  if (args.raisonFil === "flux") return "flux";
  return null;
}

export function messageBlocage(b: BlocageSaisie): string | null {
  switch (b) {
    case "flux":
      return LIBELLES.saisieBloqueFlux;
    case "confirmation":
      return LIBELLES.saisieBloqueConfirmation;
    case "sans_conversation":
      return LIBELLES.saisieSansConversation;
    case "non_configure":
      return LIBELLES.saisieNonConfigure;
    case "plafond":
      return LIBELLES.saisiePlafondAtteint;
    default:
      return null;
  }
}

export function peutEnvoyer(valeur: string, blocage: BlocageSaisie): boolean {
  if (blocage !== null) return false;
  if (valeur.trim() === "") return false;
  return valeur.length <= CHAT_LIMITS.userMessageMaxChars;
}

/** Entrée seule envoie ; Maj+Entrée = saut de ligne natif ; jamais pendant une composition IME. */
export function actionTouche(args: {
  key: string;
  shiftKey: boolean;
  isComposing: boolean;
  valeur: string;
  blocage: BlocageSaisie;
}): "envoyer" | "rien" {
  if (args.key !== "Enter" || args.shiftKey || args.isComposing) return "rien";
  return peutEnvoyer(args.valeur, args.blocage) ? "envoyer" : "rien";
}

/** Hauteur du champ : `scrollHeight` borné entre `min` et `max` (valeurs non finies ramenées à `min`). */
export function hauteurSaisie(scrollHeight: number, min: number, max: number): number {
  const h = Number.isFinite(scrollHeight) ? scrollHeight : min;
  return Math.min(Math.max(h, min), max);
}

/** Texte à placer dans la saisie pour un exemple cliquable (inchangé : les exemples à compléter finissent par une espace). */
export function texteExemple(exemple: string): string {
  return exemple;
}
