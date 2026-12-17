/**
 * Contrôleur de l'écran « Discussion » (module non React, testé) : lit un flux d'événements, le transmet au réducteur et
 * traduit les fins anormales (arrêt, coupure, échec avant flux) en actions. Les trois scénarios de haut niveau
 * (`envoyerUnMessage`, `traiterAppel`) en sont de simples assemblages ; le hook `useChatDiscussion` ne fait que les appeler.
 */
import type { ChatEvent } from "@/lib/seo/chat/evenements";
import { ApiError } from "@/lib/api-client";
import type { PieceJointeApi } from "./pieces-jointes-logic";
import { confirmerAppel, envoyerMessage, FluxCoupeError, refuserAppel } from "./chat-api";
import { erreurChatDepuis, erreurDepuisEvenement, estAnnulation, type ContexteErreurChat, type OptionsErreurChat } from "./chat-erreurs";
import { chatReducer, etatPourConversation, type ChatAction } from "./chat-etat-logic";
import type { ChatFilState, ErreurChat } from "./chat-types";

// ── Action supplémentaire : retrait du message à renvoyer ─────

/** Actions du contrôleur : celles du réducteur, plus le retrait du message utilisateur local à renvoyer. */
export type ActionControleur = ChatAction | { type: "retirer_envoi" } | { type: "reinitialiser"; conversationId: string | null };

/**
 * Réducteur de l'écran : `chatReducer` plus `retirer_envoi`. Retire le DERNIER message du fil s'il est un message
 * utilisateur resté local (le serveur ne l'a jamais accepté : échec avant le flux) et identique à `dernierEnvoi`. « Renvoyer »
 * ne duplique ainsi pas le message affiché. Un message déjà enregistré par le serveur (id réel) est conservé : le renvoyer
 * crée vraiment un second message, et l'écran le montre tel quel.
 */
export function reducerChat(state: ChatFilState, action: ActionControleur): ChatFilState {
  if (action.type === "reinitialiser") return etatPourConversation(action.conversationId);
  if (action.type !== "retirer_envoi") return chatReducer(state, action);
  const dernier = state.messages[state.messages.length - 1];
  if (!dernier || dernier.role !== "UTILISATEUR" || !dernier.local || state.dernierEnvoi === null) return state;
  const texte = dernier.segments.map((s) => (s.type === "texte" ? s.texte : "")).join("");
  if (texte !== state.dernierEnvoi) return state;
  return { ...state, messages: state.messages.slice(0, -1) };
}

// ── Identifiants provisoires ──────────────────────────────────

let compteur = 0;

/** Identifiants provisoires d'un envoi (`local-u-<n>` pour l'utilisateur, `local-a-<n>` pour la réponse). */
export function idsProvisoires(): { idUtilisateur: string; idAssistant: string } {
  compteur += 1;
  return { idUtilisateur: `local-u-${compteur}`, idAssistant: `local-a-${compteur}` };
}

// ── Lecture d'un flux ─────────────────────────────────────────

export interface ResultatFlux {
  /** Le flux s'est terminé par `done` ou `error`. */
  termine: boolean;
  /** Erreur à signaler (événement `error`, coupure, échec) ; nulle pour une fin normale ou un arrêt de l'utilisateur. */
  erreur: ErreurChat | null;
  /** Titre renvoyé par `done`, s'il y en a un. */
  titre: string | null;
  /** Échec survenu AVANT l'ouverture du flux (réponse JSON d'erreur) : son code HTTP. */
  echecAvantFlux: { status: number } | null;
}

export interface ParamsFlux {
  ouvrir: () => Promise<AsyncIterable<ChatEvent>>;
  signal: AbortSignal;
  dispatch: (action: ActionControleur) => void;
  contexte: ContexteErreurChat;
  modele: string | null;
  opts?: OptionsErreurChat;
  maintenant?: () => string;
  /** Appelé juste avant de signaler un échec survenu avant le flux (pour ranger l'état local avant l'erreur). */
  avantEchecAvantFlux?: () => void;
}

function maintenantIso(): string {
  return new Date().toISOString();
}

/** Ouvre le flux, transmet chaque événement au réducteur et dit comment il s'est terminé. N'avale aucune exception. */
export async function consommerFlux(params: ParamsFlux): Promise<ResultatFlux> {
  const { ouvrir, signal, dispatch, contexte, modele, opts, avantEchecAvantFlux } = params;
  const maintenant = params.maintenant ?? maintenantIso;
  const resultat: ResultatFlux = { termine: false, erreur: null, titre: null, echecAvantFlux: null };
  let ouvert = false;

  const coupure = () => {
    dispatch({ type: "coupure" });
    resultat.erreur = erreurChatDepuis(new FluxCoupeError(), contexte, opts);
  };

  try {
    const flux = await ouvrir();
    ouvert = true;
    for await (const evenement of flux) {
      if (signal.aborted) break;
      if (evenement.type === "error") {
        // Messages dédiés (plafond, IA non configurée) : l'erreur est construite ici, pas par le réducteur.
        const erreur = erreurDepuisEvenement(evenement, opts);
        dispatch({ type: "echec", erreur });
        resultat.termine = true;
        resultat.erreur = erreur;
        continue;
      }
      dispatch({ type: "evenement", evenement, modele, maintenant: maintenant() });
      if (evenement.type === "done") {
        resultat.termine = true;
        resultat.titre = evenement.title;
      }
    }
    if (!resultat.termine) {
      if (signal.aborted) dispatch({ type: "arret" });
      else coupure();
    }
  } catch (err) {
    if (resultat.termine) {
      // Fin déjà constatée : une exception tardive (fermeture du flux) ne change rien.
      return resultat;
    }
    if (err instanceof FluxCoupeError) {
      if (signal.aborted) dispatch({ type: "arret" });
      else coupure();
    } else if (signal.aborted || estAnnulation(err)) {
      dispatch({ type: "arret" });
    } else {
      if (!ouvert) {
        // Échec avant le flux (réponse d'erreur du serveur, réseau coupé, exception quelconque) : le serveur n'a rien exécuté.
        if (err instanceof ApiError) resultat.echecAvantFlux = { status: err.status };
        avantEchecAvantFlux?.();
      }
      const erreur = erreurChatDepuis(err, contexte, opts);
      dispatch({ type: "echec", erreur });
      resultat.erreur = erreur;
    }
  }
  return resultat;
}

// ── Scénarios de haut niveau ──────────────────────────────────

export interface ParamsCommuns {
  conversationId: string;
  signal: AbortSignal;
  dispatch: (action: ActionControleur) => void;
  modele: string | null;
  opts?: OptionsErreurChat;
  maintenant?: () => string;
}

/** Ajoute le message de l'utilisateur et une réponse vide au fil, puis lit la réponse du superviseur. */
export async function envoyerUnMessage(params: ParamsCommuns & { texte: string; pieces?: readonly PieceJointeApi[] }): Promise<ResultatFlux> {
  const { conversationId, texte, signal, dispatch } = params;
  const pieces = params.pieces ?? [];
  const maintenant = params.maintenant ?? maintenantIso;
  const ids = idsProvisoires();
  dispatch({ type: "envoi", texte, idUtilisateur: ids.idUtilisateur, idAssistant: ids.idAssistant, maintenant: maintenant(), pieces: [...pieces] });
  return consommerFlux({
    ouvrir: () => envoyerMessage(conversationId, texte, signal, pieces.map((p) => p.id)),
    signal,
    dispatch,
    contexte: "envoi",
    modele: params.modele,
    opts: params.opts,
    maintenant,
  });
}

/**
 * Confirme ou refuse une demande de confirmation. `verrou` (ensemble partagé par l'écran) garde contre le double clic : un
 * appel déjà en traitement est ignoré (aucune requête, `ignore` vrai). Si l'échec a lieu avant le flux (réponse d'erreur,
 * réseau coupé ou toute exception), la carte redevient cliquable (`appel_annule`) AVANT l'affichage de l'erreur ; l'écran
 * recharge ensuite la conversation depuis le serveur après tout échec, arrêt ou coupure de ce flux.
 */
export async function traiterAppel(
  params: ParamsCommuns & { action: "confirmer" | "refuser"; appelId: string; verrou?: Set<string> },
): Promise<ResultatFlux & { ignore?: true }> {
  const { conversationId, appelId, signal, dispatch, action, verrou } = params;
  if (verrou?.has(appelId)) return { termine: false, erreur: null, titre: null, echecAvantFlux: null, ignore: true };
  verrou?.add(appelId);
  try {
    const confirmer = action === "confirmer";
    dispatch({ type: "appel_demande", appelId, action: confirmer ? "confirmation" : "refus" });
    dispatch({ type: "suite" });
    return await consommerFlux({
      ouvrir: () => (confirmer ? confirmerAppel : refuserAppel)(conversationId, appelId, signal),
      signal,
      dispatch,
      contexte: confirmer ? "confirmation" : "refus",
      modele: params.modele,
      opts: params.opts,
      maintenant: params.maintenant,
      avantEchecAvantFlux: () => dispatch({ type: "appel_annule", appelId }),
    });
  } finally {
    verrou?.delete(appelId);
  }
}
