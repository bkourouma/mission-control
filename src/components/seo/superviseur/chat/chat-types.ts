/**
 * Types de l'écran « Discussion » du centre de pilotage : DTO du contrat HTTP (dates en chaînes ISO) et modèle d'affichage
 * (messages, appels d'outils, état du fil). Module pur, sans React. Les types de base viennent de `@/lib/seo/chat/types`.
 */
import type { PieceJointeApi } from "./pieces-jointes-logic";
import type {
  ChatConversation,
  ChatMessage,
  ChatMessageStatus,
  ChatRole,
  ChatToolCall,
  ChatToolCallStatus,
  ChatToolKind,
} from "@/lib/seo/chat/types";

// ── DTO du contrat HTTP ───────────────────────────────────────

/** Remplace les `Date` par des chaînes ISO (ce que renvoie JSON). */
export type DateEnChaine<T> = {
  [K in keyof T]: [Exclude<T[K], null>] extends [Date] ? (null extends T[K] ? string | null : string) : T[K];
};

/** Conversation du contrat HTTP : `awaitingConfirmation` = au moins une demande de confirmation attend (liste et détail). */
export type ChatConversationDto = DateEnChaine<ChatConversation> & { awaitingConfirmation: boolean };
export type ChatMessageDto = DateEnChaine<ChatMessage>;
/** Appel d'outil du contrat HTTP : `label` = libellé français de l'outil (le même que l'événement `tool_start`). */
export type ChatToolCallDto = DateEnChaine<ChatToolCall> & { label: string };
export type ChatMessageAvecAppelsDto = ChatMessageDto & { appels: ChatToolCallDto[]; piecesJointes?: PieceJointeApi[] };

/** `GET` et `PUT /api/seo/superviseur/chat/etat`. */
export interface ChatEtatDto {
  configure: boolean;
  modele: string;
  depenseMoisUsd: number;
  plafondUsd: number;
  plafondAtteint: boolean;
}

export interface ChatConversationReponse {
  conversation: ChatConversationDto;
  messages: ChatMessageAvecAppelsDto[];
}

// ── Modèle d'affichage ────────────────────────────────────────

/** Action locale en cours sur une carte de confirmation (garde contre le double clic). */
export type ActionAppel = "aucune" | "confirmation" | "refus";

/** Un appel d'outil affiché. `statut` suit le cycle de `CHAT_TOOL_CALL_TRANSITIONS`. */
export interface AppelAffiche {
  /** Identifiant de la ligne `ChatToolCall` : c'est lui qu'on passe à confirmer / refuser. */
  id: string;
  callId: string;
  nom: string;
  libelle: string;
  genre: ChatToolKind;
  statut: ChatToolCallStatus;
  /** Résumé lisible fourni par le serveur (fin d'appel, ou texte de la demande de confirmation). */
  resume: string;
  erreurCode: string | null;
  erreurMessage: string | null;
  coutEstimeUsd: number | null;
  siteId: string | null;
  /** Date de création (ISO) quand elle est connue : sert à détecter l'expiration. */
  creeLe: string | null;
  action: ActionAppel;
}

/** Un morceau de réponse, dans l'ordre d'arrivée : du texte (markdown) ou un appel d'outil. */
export type SegmentMessage = { type: "texte"; texte: string } | { type: "appel"; appel: AppelAffiche };

export interface MessageAffiche {
  id: string;
  role: ChatRole;
  segments: SegmentMessage[];
  statut: ChatMessageStatus;
  modele: string | null;
  coutUsd: number;
  tokensEntree: number;
  tokensSortie: number;
  /** Message d'erreur conservé pour un message au statut `ERREUR`. */
  erreur: string | null;
  creeLe: string | null;
  /** Fichiers joints à un message utilisateur. */
  pieces?: PieceJointeApi[];
  /** Vrai tant que l'identifiant est provisoire (message ajouté localement avant `message_start`). */
  local: boolean;
}

export type GenreErreurChat = "http" | "flux" | "coupure";

/** Erreur à montrer sous le fil. `renvoyable` : proposer « Renvoyer le message ». */
export interface ErreurChat {
  genre: GenreErreurChat;
  message: string;
  code: string | null;
  status: number | null;
  renvoyable: boolean;
}

export type PhaseChat = "repos" | "flux";

/** État de l'écran pour la conversation affichée (voir `chat-etat-logic.ts`). */
export interface ChatFilState {
  conversationId: string | null;
  messages: MessageAffiche[];
  phase: PhaseChat;
  erreur: ErreurChat | null;
  /** Titre renvoyé par l'événement `done` (le parent met la liste à jour). */
  titre: string | null;
  /** Nature du flux en cours ou du dernier flux : `envoi` (un message) ou `suite` (confirmation ou refus). Nul avant tout flux ou après un chargement. */
  fluxType: "envoi" | "suite" | null;
  /** Texte du dernier message envoyé : pour « Renvoyer ». */
  dernierEnvoi: string | null;
}

export type { ChatMessageStatus, ChatRole, ChatToolCallStatus, ChatToolKind };
