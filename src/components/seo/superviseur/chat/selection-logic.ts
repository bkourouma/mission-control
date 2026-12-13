/**
 * Logique pure de sélection de la conversation (module non React, testé) : accord entre l'état local du fil, l'adresse
 * (`?c=`) et la pastille « en attente » de la liste.
 *
 * Problème traité : à la création d'une conversation (première phrase sans conversation), l'état local pointe tout de suite
 * vers la nouvelle conversation, mais l'adresse ne suit qu'après un aller-retour serveur (`router.replace`, page dynamique).
 * Tant que l'adresse n'a pas rattrapé, rien ne doit annuler le flux ni remettre l'état à zéro. Le protocole : `envoyer` pose
 * une attente (`attendreAdresse`) ; `decisionChangement` la garde tant que l'adresse n'a pas bougé, l'efface quand l'adresse
 * a rattrapé, et la tient pour périmée si l'utilisateur navigue ailleurs (alors : remise à zéro, flux annulé).
 */
import type { ChatConversationDto } from "./chat-types";

/** Attente posée par `envoyer` : l'adresse doit devenir `id` ; `adresseAvant` est l'adresse au moment de la pose. */
export interface AttenteAdresse {
  id: string;
  adresseAvant: string | null;
}

export function attendreAdresse(id: string, adresseAvant: string | null): AttenteAdresse {
  return { id, adresseAvant };
}

export interface EntreeDecision {
  /** Conversation de l'état local du fil. */
  conversationIdEtat: string | null;
  /** Conversation de l'adresse (`?c=`). */
  conversationIdAdresse: string | null;
  /** Attente en cours, nulle si aucune. */
  attente: AttenteAdresse | null;
}

export interface Decision {
  /** `reinitialiser` : abandonner le flux et remettre l'état à zéro pour l'adresse ; `rien` : ne toucher à rien. */
  action: "rien" | "reinitialiser";
  /** Attente à conserver (nulle : effacée). Renvoie le même objet quand elle est conservée. */
  attente: AttenteAdresse | null;
}

/** Décide, à chaque changement d'état ou d'adresse, s'il faut remettre le fil à zéro. */
export function decisionChangement({ conversationIdEtat, conversationIdAdresse, attente }: EntreeDecision): Decision {
  if (attente) {
    // L'adresse a rattrapé l'état : l'attente est terminée.
    if (conversationIdAdresse === attente.id) {
      return { action: conversationIdEtat === conversationIdAdresse ? "rien" : "reinitialiser", attente: null };
    }
    // L'adresse n'a pas encore bougé : la nouvelle conversation de l'état est légitime.
    if (conversationIdAdresse === attente.adresseAvant && conversationIdEtat === attente.id) {
      return { action: "rien", attente };
    }
    // Navigation de l'utilisateur ailleurs : l'attente est périmée.
  }
  return { action: conversationIdEtat === conversationIdAdresse ? "rien" : "reinitialiser", attente: null };
}

/** Conversation à présenter à l'écran : la nouvelle conversation pendant l'attente, sinon celle de l'adresse. */
export function conversationVisible({ conversationIdEtat, conversationIdAdresse, attente }: EntreeDecision): string | null {
  if (attente && conversationIdAdresse === attente.adresseAvant && conversationIdEtat === attente.id) return attente.id;
  return conversationIdAdresse;
}

/**
 * Ensemble des conversations de la liste qui attendent une confirmation (pastille). Pour la conversation de l'état local,
 * l'état local fait foi quand il est connu (`nbEnAttenteLocal` non nul) : on l'ajoute s'il y a des demandes, on la retire sinon.
 * `nbEnAttenteLocal` nul : l'état n'est pas encore chargé, la liste fait foi.
 */
export function ensembleAttentes(
  conversations: readonly Pick<ChatConversationDto, "id" | "awaitingConfirmation">[],
  conversationIdEtat: string | null,
  nbEnAttenteLocal: number | null,
): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const c of conversations) if (c.awaitingConfirmation === true) ids.add(c.id);
  if (conversationIdEtat !== null && nbEnAttenteLocal !== null) {
    if (nbEnAttenteLocal > 0) ids.add(conversationIdEtat);
    else ids.delete(conversationIdEtat);
  }
  return ids;
}

/** Raison pour laquelle une demande de confirmation / refus n'est pas traitée ; nulle si elle peut partir. */
export type RaisonIgnoree = "sans_conversation" | "flux_en_cours" | "deja_en_traitement";

/** Garde de `traiter` : une confirmation ou un refus n'est jamais lancé pendant un flux ni deux fois pour le même appel. */
export function raisonIgnoree(p: { conversationId: string | null; appelId: string; verrou: ReadonlySet<string>; fluxEnCours: boolean }): RaisonIgnoree | null {
  if (!p.conversationId) return "sans_conversation";
  if (p.fluxEnCours) return "flux_en_cours";
  if (p.verrou.has(p.appelId)) return "deja_en_traitement";
  return null;
}
