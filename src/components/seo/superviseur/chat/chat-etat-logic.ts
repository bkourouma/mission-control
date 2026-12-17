/**
 * Logique pure de l'état du fil de discussion (réducteur, sélecteurs, reprise depuis le serveur). Aucun React, aucun fetch :
 * l'écran envoie des actions, ce module calcule le nouvel état sans jamais modifier l'ancien.
 */
import { CHAT_LIMITS } from "@/lib/seo/chat/types";
import type { ChatEvent } from "@/lib/seo/chat/evenements";
import type { PieceJointeApi } from "./pieces-jointes-logic";
import { LIBELLES } from "./chat-libelles";
import type {
  AppelAffiche,
  ChatFilState,
  ChatMessageAvecAppelsDto,
  ChatToolCallDto,
  ChatToolCallStatus,
  ErreurChat,
  MessageAffiche,
  SegmentMessage,
} from "./chat-types";

/** Résumé posé sur un appel dont le suivi s'est arrêté avant sa fin. */
export const RESUME_APPEL_INTERROMPU = "Suivi interrompu\u00a0: rechargez la discussion pour voir le résultat.";

// ── État initial ──────────────────────────────────────────────

export const ETAT_INITIAL: ChatFilState = {
  conversationId: null,
  messages: [],
  phase: "repos",
  erreur: null,
  titre: null,
  fluxType: null,
  dernierEnvoi: null,
};

export function etatPourConversation(conversationId: string | null): ChatFilState {
  return { ...ETAT_INITIAL, conversationId };
}

// ── Actions ───────────────────────────────────────────────────

export type ChatAction =
  | { type: "charger"; conversationId: string; messages: ChatMessageAvecAppelsDto[] }
  | { type: "envoi"; texte: string; idUtilisateur: string; idAssistant: string; maintenant: string; pieces?: PieceJointeApi[] }
  | { type: "suite" }
  | { type: "appel_demande"; appelId: string; action: "confirmation" | "refus" }
  | { type: "appel_annule"; appelId: string }
  | { type: "evenement"; evenement: ChatEvent; modele?: string | null; maintenant?: string }
  | { type: "coupure" }
  | { type: "arret" }
  | { type: "echec"; erreur: ErreurChat }
  | { type: "effacer_erreur" };

// ── Libellés et statuts ───────────────────────────────────────

/** Libellé lisible d'un outil à partir de son nom technique (« lire_positions » devient « Lire positions »). */
export function libelleOutil(nom: string): string {
  const texte = nom
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_\-\s]+/g, " ")
    .trim()
    .toLowerCase();
  return texte.charAt(0).toUpperCase() + texte.slice(1);
}

/** Statut d'un appel à la fin de son exécution. */
export function statutAppelDepuisFin(ok: boolean, errorCode: string | null): ChatToolCallStatus {
  if (errorCode === "REFUSE_PAR_UTILISATEUR") return "REFUSE";
  if (errorCode === "EXPIRE") return "EXPIRE";
  return ok ? "REUSSI" : "ECHOUE";
}

/** Vrai si une demande de confirmation a dépassé sa durée de validité. */
export function appelExpire(appel: AppelAffiche, maintenant: Date): boolean {
  if (appel.statut !== "A_CONFIRMER" || !appel.creeLe) return false;
  const cree = Date.parse(appel.creeLe);
  if (Number.isNaN(cree)) return false;
  return cree + CHAT_LIMITS.confirmationTtlMs < maintenant.getTime();
}

// ── Reprise depuis le serveur ─────────────────────────────────

export function appelDepuisDto(dto: ChatToolCallDto): AppelAffiche {
  return {
    id: dto.id,
    callId: dto.callId,
    nom: dto.toolName,
    libelle: dto.label && dto.label.trim() !== "" ? dto.label : libelleOutil(dto.toolName),
    genre: dto.kind,
    statut: dto.status,
    resume: dto.summary,
    erreurCode: dto.errorCode,
    erreurMessage: dto.errorMessage,
    coutEstimeUsd: dto.estimatedCostUsd,
    siteId: dto.siteId,
    creeLe: dto.createdAt,
    action: "aucune",
  };
}

export function messagesDepuisServeur(messages: ChatMessageAvecAppelsDto[], maintenant: Date = new Date()): MessageAffiche[] {
  return messages.map((dto) => {
    const segments: SegmentMessage[] = [];
    if (dto.role === "ASSISTANT") {
      const appels = [...dto.appels].sort((a, b) => a.rank - b.rank);
      for (const appelDto of appels) {
        let appel = appelDepuisDto(appelDto);
        // Un appel rechargé CONFIRME ou EN_COURS n'a plus de flux qui le suit : il ne doit pas rester « en cours » sans issue.
        if ((appel.statut === "CONFIRME" || appel.statut === "EN_COURS") && !appel.resume) appel = { ...appel, resume: RESUME_APPEL_INTERROMPU };
        if (appelExpire(appel, maintenant)) appel = { ...appel, statut: "EXPIRE" };
        segments.push({ type: "appel", appel });
      }
      if (dto.content !== "") segments.push({ type: "texte", texte: dto.content });
    } else {
      segments.push({ type: "texte", texte: dto.content });
    }
    return {
      id: dto.id,
      role: dto.role,
      segments,
      statut: dto.status === "EN_COURS" ? "INTERROMPU" : dto.status,
      modele: dto.model,
      coutUsd: dto.costUsd,
      tokensEntree: dto.inputTokens,
      tokensSortie: dto.outputTokens,
      erreur: dto.errorMessage,
      creeLe: dto.createdAt,
      ...(dto.piecesJointes && dto.piecesJointes.length > 0 ? { pieces: dto.piecesJointes } : {}),
      local: false,
    };
  });
}

// ── Sélecteurs ────────────────────────────────────────────────

function indexMessageEnCours(messages: MessageAffiche[]): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "ASSISTANT" && messages[i].statut === "EN_COURS") return i;
  }
  return -1;
}

export function messageEnCours(state: ChatFilState): MessageAffiche | null {
  const i = indexMessageEnCours(state.messages);
  return i >= 0 ? state.messages[i] : null;
}

export function texteDuMessage(message: MessageAffiche): string {
  return message.segments.map((s) => (s.type === "texte" ? s.texte : "")).join("");
}

export function appelsEnAttente(state: ChatFilState): AppelAffiche[] {
  const resultat: AppelAffiche[] = [];
  for (const message of state.messages) {
    for (const segment of message.segments) {
      if (segment.type === "appel" && segment.appel.statut === "A_CONFIRMER") resultat.push(segment.appel);
    }
  }
  return resultat;
}

export function appelParId(state: ChatFilState, id: string): AppelAffiche | null {
  for (const message of state.messages) {
    for (const segment of message.segments) {
      if (segment.type === "appel" && segment.appel.id === id) return segment.appel;
    }
  }
  return null;
}

export function raisonBlocageSaisie(state: ChatFilState): "flux" | "confirmation" | null {
  if (state.phase === "flux") return "flux";
  if (appelsEnAttente(state).length > 0) return "confirmation";
  return null;
}

export function peutRenvoyer(state: ChatFilState): boolean {
  return state.fluxType === "envoi" && state.erreur !== null && state.erreur.renvoyable && state.dernierEnvoi !== null && state.dernierEnvoi !== "";
}

// ── Aides de transformation (jamais de mutation) ──────────────

/** Applique `fn` à l'appel d'identifiant `id`, où qu'il soit. Renvoie les mêmes messages si l'appel est introuvable. */
function majAppel(messages: MessageAffiche[], id: string, fn: (appel: AppelAffiche) => AppelAffiche): MessageAffiche[] {
  return messages.map((message) => {
    if (!message.segments.some((s) => s.type === "appel" && s.appel.id === id)) return message;
    return {
      ...message,
      segments: message.segments.map((s) => (s.type === "appel" && s.appel.id === id ? { type: "appel", appel: fn(s.appel) } : s)),
    };
  });
}

/** Les appels encore EN_COURS sans résumé reçoivent le résumé « suivi interrompu ». */
function appelsOuvertsInterrompus(message: MessageAffiche): MessageAffiche {
  if (!message.segments.some((s) => s.type === "appel" && s.appel.statut === "EN_COURS" && !s.appel.resume)) return message;
  return {
    ...message,
    segments: message.segments.map((s) =>
      s.type === "appel" && s.appel.statut === "EN_COURS" && !s.appel.resume
        ? { type: "appel", appel: { ...s.appel, resume: RESUME_APPEL_INTERROMPU } }
        : s,
    ),
  };
}

function majMessageEnCours(state: ChatFilState, fn: (message: MessageAffiche) => MessageAffiche): ChatFilState {
  const i = indexMessageEnCours(state.messages);
  if (i < 0) return state;
  return { ...state, messages: state.messages.map((m, k) => (k === i ? fn(m) : m)) };
}

function nouvelAppel(partie: Pick<AppelAffiche, "id" | "callId" | "nom" | "libelle" | "genre" | "statut" | "resume"> & Partial<AppelAffiche>): AppelAffiche {
  return {
    erreurCode: null,
    erreurMessage: null,
    coutEstimeUsd: null,
    siteId: null,
    creeLe: null,
    action: "aucune",
    ...partie,
  };
}

function ajouteSegmentAppel(state: ChatFilState, appel: AppelAffiche): ChatFilState {
  return majMessageEnCours(state, (m) => ({ ...m, segments: [...m.segments, { type: "appel", appel }] }));
}

function messageAssistantVide(id: string, local: boolean, maintenant: string | null): MessageAffiche {
  return {
    id,
    role: "ASSISTANT",
    segments: [],
    statut: "EN_COURS",
    modele: null,
    coutUsd: 0,
    tokensEntree: 0,
    tokensSortie: 0,
    erreur: null,
    creeLe: maintenant,
    local,
  };
}

// ── Fins de flux ──────────────────────────────────────────────

/** « Renvoyer le message » n'a de sens que pour un flux d'envoi : jamais après une confirmation ou un refus. */
function erreurPourFlux(state: ChatFilState, erreur: ErreurChat): ErreurChat {
  return state.fluxType === "envoi" || !erreur.renvoyable ? erreur : { ...erreur, renvoyable: false };
}

/** Après l'échec d'un flux `suite`, les cartes ne restent pas figées sur « Exécution en cours… » (le contrôleur recharge l'état du serveur). */
function sansActionsLocales(state: ChatFilState, messages: MessageAffiche[]): MessageAffiche[] {
  if (state.fluxType !== "suite") return messages;
  return messages.map((message) => {
    if (!message.segments.some((s) => s.type === "appel" && s.appel.action !== "aucune")) return message;
    return {
      ...message,
      segments: message.segments.map((s) => (s.type === "appel" && s.appel.action !== "aucune" ? { type: "appel", appel: { ...s.appel, action: "aucune" } } : s)),
    };
  });
}

function finInterrompue(state: ChatFilState, erreur: ErreurChat | null, retireSiVide: boolean): ChatFilState {
  const i = indexMessageEnCours(state.messages);
  let messages = state.messages;
  if (i >= 0) {
    const m = messages[i];
    if (retireSiVide && m.segments.length === 0) {
      messages = messages.filter((_, k) => k !== i);
    } else {
      messages = messages.map((x, k) => (k === i ? appelsOuvertsInterrompus({ ...m, statut: "INTERROMPU" }) : x));
    }
  }
  return { ...state, messages: sansActionsLocales(state, messages), phase: "repos", erreur: erreur && erreurPourFlux(state, erreur) };
}

function appliqueEchec(state: ChatFilState, erreurBrute: ErreurChat): ChatFilState {
  const erreur = erreurPourFlux(state, erreurBrute);
  const i = indexMessageEnCours(state.messages);
  let messages = state.messages;
  if (i >= 0) {
    const m = messages[i];
    if (m.segments.length === 0 && m.local) {
      messages = messages.filter((_, k) => k !== i);
    } else {
      messages = messages.map((x, k) => (k === i ? appelsOuvertsInterrompus({ ...m, statut: "ERREUR", erreur: erreur.message }) : x));
    }
  }
  return { ...state, messages: sansActionsLocales(state, messages), phase: "repos", erreur };
}

// ── Événements du flux ────────────────────────────────────────

function appliqueEvenement(state: ChatFilState, evenement: ChatEvent, modele: string | null, maintenant: string | null): ChatFilState {
  switch (evenement.type) {
    case "message_start": {
      let messages = state.messages;
      const i = indexMessageEnCours(messages);
      if (i >= 0 && messages[i].local) {
        messages = messages.map((m, k) => (k === i ? { ...m, id: evenement.messageId, local: false } : m));
      } else {
        messages = [...messages, messageAssistantVide(evenement.messageId, false, maintenant)];
      }
      if (evenement.userMessageId) {
        let j = -1;
        for (let k = messages.length - 1; k >= 0; k--) {
          if (messages[k].role === "UTILISATEUR" && messages[k].local) {
            j = k;
            break;
          }
        }
        if (j >= 0) messages = messages.map((m, k) => (k === j ? { ...m, id: evenement.userMessageId as string, local: false } : m));
      }
      return { ...state, messages };
    }

    case "delta":
      return majMessageEnCours(state, (m) => {
        const dernier = m.segments[m.segments.length - 1];
        if (dernier && dernier.type === "texte") {
          const segments = m.segments.slice(0, -1);
          segments.push({ type: "texte", texte: dernier.texte + evenement.text });
          return { ...m, segments };
        }
        return { ...m, segments: [...m.segments, { type: "texte", texte: evenement.text }] };
      });

    case "tool_start": {
      if (appelParId(state, evenement.id)) {
        return { ...state, messages: majAppel(state.messages, evenement.id, (a) => ({ ...a, statut: "EN_COURS", action: "aucune" })) };
      }
      return ajouteSegmentAppel(
        state,
        nouvelAppel({
          id: evenement.id,
          callId: evenement.callId,
          nom: evenement.name,
          libelle: evenement.label,
          genre: evenement.kind,
          statut: "EN_COURS",
          resume: "",
        }),
      );
    }

    case "tool_end":
      return {
        ...state,
        messages: majAppel(state.messages, evenement.id, (a) => {
          const statut = statutAppelDepuisFin(evenement.ok, evenement.errorCode);
          return {
            ...a,
            statut,
            resume: evenement.summary,
            erreurCode: statut === "ECHOUE" ? evenement.errorCode : a.erreurCode,
            erreurMessage: statut === "ECHOUE" ? evenement.summary : a.erreurMessage,
            action: "aucune",
          };
        }),
      };

    case "confirmation": {
      if (appelParId(state, evenement.id)) {
        return {
          ...state,
          messages: majAppel(state.messages, evenement.id, (a) => ({
            ...a,
            statut: "A_CONFIRMER",
            resume: evenement.summary,
            coutEstimeUsd: evenement.estimatedCostUsd,
            siteId: evenement.siteId,
            genre: "ECRITURE",
            action: "aucune",
          })),
        };
      }
      return ajouteSegmentAppel(
        state,
        nouvelAppel({
          id: evenement.id,
          callId: evenement.id,
          nom: evenement.name,
          libelle: evenement.label,
          genre: "ECRITURE",
          statut: "A_CONFIRMER",
          resume: evenement.summary,
          coutEstimeUsd: evenement.estimatedCostUsd,
          siteId: evenement.siteId,
        }),
      );
    }

    case "done": {
      let i = state.messages.findIndex((m) => m.id === evenement.messageId);
      if (i < 0) i = indexMessageEnCours(state.messages);
      let messages = state.messages;
      if (i >= 0) {
        const m = messages[i];
        // Un `done` visant un message déjà terminé, ou issu d'un flux de confirmation (`suite`) qui attend encore une confirmation,
        // ne réécrit ni coût, ni jetons, ni modèle, ni statut. Le premier `done` d'un envoi (même en attente de confirmation) les pose.
        const conserve = m.statut !== "EN_COURS" || (evenement.awaitingConfirmation && state.fluxType === "suite");
        if (m.segments.length === 0 && !conserve) {
          messages = messages.filter((_, k) => k !== i);
        } else {
          let fini: MessageAffiche = conserve
            ? m
            : {
                ...m,
                statut: evenement.status,
                coutUsd: evenement.costUsd,
                tokensEntree: evenement.inputTokens,
                tokensSortie: evenement.outputTokens,
                modele,
              };
          if (!evenement.awaitingConfirmation) fini = appelsOuvertsInterrompus(fini);
          messages = messages.map((x, k) => (k === i ? fini : x));
        }
      }
      return { ...state, messages, phase: "repos", titre: evenement.title ?? state.titre };
    }

    case "error":
      return appliqueEchec(state, {
        genre: "flux",
        message: evenement.error,
        code: evenement.code ?? null,
        status: evenement.status,
        renvoyable: evenement.status !== 402 && evenement.status !== 503,
      });

    default:
      // `start` et tout événement inconnu (plus récent que ce client) sont ignorés.
      return state;
  }
}

// ── Réducteur ─────────────────────────────────────────────────

export function chatReducer(state: ChatFilState, action: ChatAction): ChatFilState {
  switch (action.type) {
    case "charger":
      return {
        ...etatPourConversation(action.conversationId),
        messages: messagesDepuisServeur(action.messages),
      };

    case "envoi": {
      if (state.phase === "flux") return state;
      const utilisateur: MessageAffiche = {
        id: action.idUtilisateur,
        role: "UTILISATEUR",
        segments: [{ type: "texte", texte: action.texte }],
        statut: "TERMINE",
        modele: null,
        coutUsd: 0,
        tokensEntree: 0,
        tokensSortie: 0,
        erreur: null,
        creeLe: action.maintenant,
        ...(action.pieces && action.pieces.length > 0 ? { pieces: action.pieces } : {}),
        local: true,
      };
      return {
        ...state,
        messages: [...state.messages, utilisateur, messageAssistantVide(action.idAssistant, true, action.maintenant)],
        phase: "flux",
        erreur: null,
        fluxType: "envoi",
        dernierEnvoi: action.texte,
      };
    }

    case "suite":
      return { ...state, phase: "flux", erreur: null, fluxType: "suite" };

    case "appel_demande": {
      const appel = appelParId(state, action.appelId);
      if (!appel || appel.statut !== "A_CONFIRMER" || appel.action !== "aucune") return state;
      return { ...state, messages: majAppel(state.messages, action.appelId, (a) => ({ ...a, action: action.action })) };
    }

    case "appel_annule":
      return { ...state, messages: majAppel(state.messages, action.appelId, (a) => ({ ...a, action: "aucune" })) };

    case "evenement":
      return appliqueEvenement(state, action.evenement, action.modele ?? null, action.maintenant ?? null);

    case "coupure":
      return finInterrompue(
        state,
        { genre: "coupure", message: LIBELLES.coupure, code: null, status: null, renvoyable: true },
        false,
      );

    case "arret":
      return finInterrompue(state, null, true);

    case "echec":
      return appliqueEchec(state, action.erreur);

    case "effacer_erreur":
      return state.erreur ? { ...state, erreur: null } : state;
  }
}

/**
 * Le squelette de chargement du fil n'a de sens que tant que le fil est vide : une conversation que `envoyer` vient de créer
 * (adresse rattrapée, détail pas encore arrivé) montre déjà le message envoyé et la réponse en flux, qu'un squelette ne doit pas masquer.
 */
export function afficherSquelette(p: {
  conversationId: string | null;
  enAttenteAdresse: boolean;
  detailEnAttente: boolean;
  detailArrive: boolean;
  detailAMessages: boolean;
  state: Pick<ChatFilState, "messages" | "dernierEnvoi" | "phase">;
}): boolean {
  if (p.conversationId === null || p.enAttenteAdresse) return false;
  if (p.detailEnAttente) return p.state.messages.length === 0;
  return p.detailArrive && p.state.messages.length === 0 && p.detailAMessages && p.state.dernierEnvoi === null && p.state.phase === "repos";
}
