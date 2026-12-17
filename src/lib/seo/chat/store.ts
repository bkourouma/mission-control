/**
 * Magasin de la discussion avec le superviseur SEO : conversations, messages et appels d'outils (journal d'audit).
 *
 * Règles de conception :
 * - aucune lecture d'environnement ni de base à l'import : le client Prisma par défaut est chargé à la demande (`@/lib/db`) ;
 * - transactions courtes (la base SQLite est partagée avec un worker) : uniquement des requêtes unitaires, jamais de SQL brut ;
 * - toute transition d'état passe par un `updateMany` GARDÉ par le statut de départ (verrou optimiste) : de deux appels
 *   simultanés, un seul obtient la ligne ;
 * - les entrées d'un appel d'outil passent OBLIGATOIREMENT par `serialiserEntrees` ; les textes libres stockés passent par
 *   `messageSur` / `bornerResultat` : aucun secret n'est écrit en clair.
 *
 * Valeurs énumérées inconnues en base (texte libre) : repli prudent documenté à chaque conversion.
 */
import type { PrismaClient } from "@/generated/prisma/client";
import { limiteEntrees } from "./outils/limites-entrees";
import { bornerResultat, lireEntreesStockees, messageSur, serialiserEntrees } from "./masquage";
import {
  CHAT_LIMITS,
  CHAT_MESSAGE_STATUSES,
  CHAT_ROLES,
  CHAT_TOOL_CALL_STATUSES,
  CHAT_TOOL_CALL_TRANSITIONS,
  CHAT_TOOL_KINDS,
  DEFAULT_CHAT_MONTHLY_CAP_USD,
  DEFAULT_CHAT_TITLE,
  MAX_CHAT_MONTHLY_CAP_USD,
  type ChatConversation,
  type ChatHistoryMessage,
  type ChatMessage,
  type ChatMessageStatus,
  type ChatRole,
  type ChatToolCall,
  type ChatToolCallStatus,
  type ChatToolErrorCode,
  type ChatToolKind,
} from "./types";

// ── Dépendances et erreurs ────────────────────────────────────

export interface DepsStore {
  prisma?: PrismaClient;
  maintenant?: () => Date;
}

export type CodeErreurStore =
  | "CONVERSATION_INTROUVABLE"
  | "MESSAGE_INTROUVABLE"
  | "APPEL_INTROUVABLE"
  | "SITE_INTROUVABLE"
  | "MESSAGE_VIDE"
  | "MESSAGE_TROP_LONG"
  | "TITRE_VIDE"
  | "PLAFOND_INVALIDE"
  | "PIECES_JOINTES_INVALIDES";

export class ErreurStoreChat extends Error {
  readonly code: CodeErreurStore;
  constructor(code: CodeErreurStore, message: string) {
    super(message);
    this.name = "ErreurStoreChat";
    this.code = code;
  }
}

async function clientDe(deps: DepsStore): Promise<PrismaClient> {
  if (deps.prisma) return deps.prisma;
  return (await import("@/lib/db")).prisma;
}

function maintenantDe(deps: DepsStore): Date {
  return deps.maintenant ? deps.maintenant() : new Date();
}

// ── Constantes ────────────────────────────────────────────────

const TITRE_PROVISOIRE_MAX = 60;
const LIMITE_LISTE_DEFAUT = 50;
const LIMITE_LISTE_MAX = 200;
const ORPHELIN_DELAI_DEFAUT_MS = 10 * 60_000;
const MESSAGE_ORPHELIN = "Réponse interrompue : le serveur s'est arrêté.";
const MESSAGE_REFUS = "Vous avez refusé cette action.";
const MESSAGE_EXPIRE = "Cette demande n'a pas été confirmée à temps.";
const ID_REGLAGE = 1;

// ── Conversion des lignes ─────────────────────────────────────

interface LigneConversation {
  id: string;
  title: string;
  siteId: string | null;
  archivedAt: Date | null;
  lastMessageAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface LigneMessage {
  id: string;
  conversationId: string;
  role: string;
  content: string;
  status: string;
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  errorMessage: string | null;
  createdAt: Date;
  finishedAt: Date | null;
}

interface LigneAppel {
  id: string;
  messageId: string;
  conversationId: string;
  callId: string;
  rank: number;
  toolName: string;
  kind: string;
  inputsJson: string;
  summary: string;
  status: string;
  resultJson: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  estimatedCostUsd: number | null;
  confirmedCostCapUsd: number | null;
  actualCostUsd: number | null;
  siteId: string | null;
  createdAt: Date;
  confirmedAt: Date | null;
  finishedAt: Date | null;
}

function enConversation(l: LigneConversation): ChatConversation {
  return {
    id: l.id,
    title: l.title,
    siteId: l.siteId,
    archivedAt: l.archivedAt,
    lastMessageAt: l.lastMessageAt,
    createdAt: l.createdAt,
    updatedAt: l.updatedAt,
  };
}

/** Rôle inconnu en base : repli sur ASSISTANT (jamais présenté comme un texte écrit par l'utilisateur). */
function roleSur(valeur: string): ChatRole {
  return (CHAT_ROLES as readonly string[]).includes(valeur) ? (valeur as ChatRole) : "ASSISTANT";
}

/** Statut de message inconnu : repli sur ERREUR (un message au statut illisible n'est jamais considéré comme complet). */
function statutMessageSur(valeur: string): ChatMessageStatus {
  return (CHAT_MESSAGE_STATUSES as readonly string[]).includes(valeur) ? (valeur as ChatMessageStatus) : "ERREUR";
}

/** Genre d'outil inconnu : repli sur ECRITURE (le plus restrictif : soumis à la politique de confirmation). */
function genreSur(valeur: string): ChatToolKind {
  return (CHAT_TOOL_KINDS as readonly string[]).includes(valeur) ? (valeur as ChatToolKind) : "ECRITURE";
}

/** Statut d'appel inconnu : repli sur ECHOUE (statut final : l'appel ne sera ni confirmé ni exécuté). */
function statutAppelSur(valeur: string): ChatToolCallStatus {
  return (CHAT_TOOL_CALL_STATUSES as readonly string[]).includes(valeur) ? (valeur as ChatToolCallStatus) : "ECHOUE";
}

function enMessage(l: LigneMessage): ChatMessage {
  return {
    id: l.id,
    conversationId: l.conversationId,
    role: roleSur(l.role),
    content: l.content,
    status: statutMessageSur(l.status),
    model: l.model,
    inputTokens: l.inputTokens,
    outputTokens: l.outputTokens,
    costUsd: l.costUsd,
    errorMessage: l.errorMessage,
    createdAt: l.createdAt,
    finishedAt: l.finishedAt,
  };
}

function enAppel(l: LigneAppel): ChatToolCall {
  return {
    id: l.id,
    messageId: l.messageId,
    conversationId: l.conversationId,
    callId: l.callId,
    rank: l.rank,
    toolName: l.toolName,
    kind: genreSur(l.kind),
    inputs: lireEntreesStockees(l.inputsJson),
    summary: l.summary,
    status: statutAppelSur(l.status),
    result: l.resultJson,
    errorCode: l.errorCode,
    errorMessage: l.errorMessage,
    estimatedCostUsd: l.estimatedCostUsd,
    confirmedCostCapUsd: l.confirmedCostCapUsd,
    actualCostUsd: l.actualCostUsd,
    siteId: l.siteId,
    createdAt: l.createdAt,
    confirmedAt: l.confirmedAt,
    finishedAt: l.finishedAt,
  };
}

// ── Utilitaires de texte ──────────────────────────────────────

/** Titre : espaces compactés, trimé, borné (le titre vide reste vide). */
function titreNettoye(titre: string): string {
  const t = titre.replace(/\s+/g, " ").trim();
  return t.length > CHAT_LIMITS.titleMaxChars ? t.slice(0, CHAT_LIMITS.titleMaxChars - 1) + "…" : t;
}

function titreProvisoire(contenu: string): string {
  const premiere = contenu.split(/\r?\n/).map((l) => l.replace(/\s+/g, " ").trim()).find((l) => l !== "") ?? "";
  if (premiere === "") return DEFAULT_CHAT_TITLE;
  return premiere.length > TITRE_PROVISOIRE_MAX ? premiere.slice(0, TITRE_PROVISOIRE_MAX - 1) + "…" : premiere;
}

// ── Conversations ─────────────────────────────────────────────

export async function creerConversation(entree: { titre?: string; siteId?: string | null }, deps: DepsStore = {}): Promise<ChatConversation> {
  const prisma = await clientDe(deps);
  const siteId = entree.siteId ?? null;
  if (siteId !== null) {
    const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true } });
    if (!site) throw new ErreurStoreChat("SITE_INTROUVABLE", "Ce site n'existe pas.");
  }
  const titre = titreNettoye(entree.titre ?? "") || DEFAULT_CHAT_TITLE;
  const maintenant = maintenantDe(deps);
  const ligne = await prisma.seoChatConversation.create({ data: { title: titre, siteId, createdAt: maintenant } });
  return enConversation(ligne);
}

export async function lireConversation(id: string, deps: DepsStore = {}): Promise<ChatConversation | null> {
  const prisma = await clientDe(deps);
  const ligne = await prisma.seoChatConversation.findUnique({ where: { id } });
  return ligne ? enConversation(ligne) : null;
}

export async function listerConversations(
  options: { archivees?: boolean; siteId?: string; limite?: number } = {},
  deps: DepsStore = {},
): Promise<ChatConversation[]> {
  const prisma = await clientDe(deps);
  const limite =
    options.limite !== undefined && Number.isFinite(options.limite)
      ? Math.min(LIMITE_LISTE_MAX, Math.max(1, Math.floor(options.limite)))
      : LIMITE_LISTE_DEFAUT;
  const lignes = await prisma.seoChatConversation.findMany({
    where: {
      archivedAt: options.archivees ? { not: null } : null,
      ...(options.siteId !== undefined ? { siteId: options.siteId } : {}),
    },
    orderBy: [{ lastMessageAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }, { id: "desc" }],
    take: limite,
  });
  return lignes.map(enConversation);
}

export async function renommerConversation(id: string, titre: string, deps: DepsStore = {}): Promise<ChatConversation | null> {
  const propre = titreNettoye(titre);
  if (propre === "") throw new ErreurStoreChat("TITRE_VIDE", "Le titre ne peut pas être vide.");
  const prisma = await clientDe(deps);
  const { count } = await prisma.seoChatConversation.updateMany({ where: { id }, data: { title: propre } });
  if (count === 0) return null;
  return lireConversation(id, deps);
}

export async function archiverConversation(id: string, archiver = true, deps: DepsStore = {}): Promise<ChatConversation | null> {
  const prisma = await clientDe(deps);
  const { count } = await prisma.seoChatConversation.updateMany({
    where: { id },
    data: { archivedAt: archiver ? maintenantDe(deps) : null },
  });
  if (count === 0) return null;
  return lireConversation(id, deps);
}

export async function supprimerConversation(id: string, deps: DepsStore = {}): Promise<boolean> {
  const prisma = await clientDe(deps);
  const { count } = await prisma.seoChatConversation.deleteMany({ where: { id } });
  return count > 0;
}

// ── Messages ──────────────────────────────────────────────────

/** Date de création garantie STRICTEMENT postérieure à celle du dernier message du fil (ordre du fil stable, horloge figée ou non). */
async function dateApresDernierMessage(prisma: PrismaClient, conversationId: string, maintenant: Date): Promise<Date> {
  const dernier = await prisma.seoChatMessage.findFirst({
    where: { conversationId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { createdAt: true },
  });
  if (!dernier || maintenant.getTime() > dernier.createdAt.getTime()) return maintenant;
  return new Date(dernier.createdAt.getTime() + 1);
}

export async function ajouterMessageUtilisateur(conversationId: string, contenu: string, deps: DepsStore = {}): Promise<ChatMessage> {
  const texte = contenu.trim();
  if (texte === "") throw new ErreurStoreChat("MESSAGE_VIDE", "Le message est vide.");
  if (texte.length > CHAT_LIMITS.userMessageMaxChars) {
    throw new ErreurStoreChat("MESSAGE_TROP_LONG", `Le message dépasse ${CHAT_LIMITS.userMessageMaxChars} caractères.`);
  }
  const prisma = await clientDe(deps);
  const conversation = await prisma.seoChatConversation.findUnique({ where: { id: conversationId }, select: { title: true } });
  if (!conversation) throw new ErreurStoreChat("CONVERSATION_INTROUVABLE", "Cette conversation n'existe pas.");
  const maintenant = maintenantDe(deps);
  const creation = await dateApresDernierMessage(prisma, conversationId, maintenant);
  const dejaDesMessages = (await prisma.seoChatMessage.count({ where: { conversationId } })) > 0;
  const ligne = await prisma.seoChatMessage.create({
    data: { conversationId, role: "UTILISATEUR", content: texte, status: "TERMINE", createdAt: creation, finishedAt: creation },
  });
  await prisma.seoChatConversation.update({
    where: { id: conversationId },
    data: {
      lastMessageAt: creation,
      ...(!dejaDesMessages && conversation.title === DEFAULT_CHAT_TITLE ? { title: titreProvisoire(texte) } : {}),
    },
  });
  return enMessage(ligne);
}

export async function ouvrirMessageAssistant(conversationId: string, options: { model?: string } = {}, deps: DepsStore = {}): Promise<ChatMessage> {
  const prisma = await clientDe(deps);
  const conversation = await prisma.seoChatConversation.findUnique({ where: { id: conversationId }, select: { id: true } });
  if (!conversation) throw new ErreurStoreChat("CONVERSATION_INTROUVABLE", "Cette conversation n'existe pas.");
  const creation = await dateApresDernierMessage(prisma, conversationId, maintenantDe(deps));
  const ligne = await prisma.seoChatMessage.create({
    data: { conversationId, role: "ASSISTANT", content: "", status: "EN_COURS", model: options.model ?? null, createdAt: creation },
  });
  return enMessage(ligne);
}

export async function majTexteMessageAssistant(messageId: string, contenuComplet: string, deps: DepsStore = {}): Promise<boolean> {
  const prisma = await clientDe(deps);
  const { count } = await prisma.seoChatMessage.updateMany({
    where: { id: messageId, role: "ASSISTANT", status: "EN_COURS" },
    data: { content: contenuComplet.slice(0, CHAT_LIMITS.assistantMessageMaxChars) },
  });
  return count > 0;
}

export async function cloreMessageAssistant(
  messageId: string,
  bilan: {
    statut: "TERMINE" | "INTERROMPU" | "ERREUR";
    contenu?: string;
    model?: string | null;
    inputTokens?: number;
    outputTokens?: number;
    costUsd?: number;
    errorMessage?: string | null;
  },
  deps: DepsStore = {},
): Promise<ChatMessage | null> {
  const prisma = await clientDe(deps);
  const maintenant = maintenantDe(deps);
  const { count } = await prisma.seoChatMessage.updateMany({
    where: { id: messageId, role: "ASSISTANT", status: "EN_COURS" },
    data: {
      status: bilan.statut,
      finishedAt: maintenant,
      ...(bilan.contenu !== undefined ? { content: bilan.contenu.slice(0, CHAT_LIMITS.assistantMessageMaxChars) } : {}),
      ...(bilan.model !== undefined ? { model: bilan.model } : {}),
      ...(bilan.inputTokens !== undefined ? { inputTokens: bilan.inputTokens } : {}),
      ...(bilan.outputTokens !== undefined ? { outputTokens: bilan.outputTokens } : {}),
      ...(bilan.costUsd !== undefined ? { costUsd: bilan.costUsd } : {}),
      ...(bilan.errorMessage !== undefined ? { errorMessage: bilan.errorMessage === null ? null : messageSur(bilan.errorMessage) } : {}),
    },
  });
  if (count === 0) return null;
  const ligne = await prisma.seoChatMessage.findUnique({ where: { id: messageId } });
  if (!ligne) return null;
  await prisma.seoChatConversation.updateMany({ where: { id: ligne.conversationId }, data: { lastMessageAt: maintenant } });
  return enMessage(ligne);
}

export async function interrompreMessagesOrphelins(options: { plusVieuxQueMs?: number } = {}, deps: DepsStore = {}): Promise<number> {
  const prisma = await clientDe(deps);
  const maintenant = maintenantDe(deps);
  const delai = options.plusVieuxQueMs ?? ORPHELIN_DELAI_DEFAUT_MS;
  const { count } = await prisma.seoChatMessage.updateMany({
    where: { status: "EN_COURS", createdAt: { lt: new Date(maintenant.getTime() - delai) } },
    data: { status: "INTERROMPU", errorMessage: MESSAGE_ORPHELIN, finishedAt: maintenant },
  });
  return count;
}

export async function listerMessages(conversationId: string, deps: DepsStore = {}): Promise<ChatMessage[]> {
  const prisma = await clientDe(deps);
  const lignes = await prisma.seoChatMessage.findMany({ where: { conversationId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  return lignes.map(enMessage);
}

export async function chargerHistoriquePourModele(
  conversationId: string,
  options: { max?: number } = {},
  deps: DepsStore = {},
): Promise<ChatHistoryMessage[]> {
  const prisma = await clientDe(deps);
  const max = options.max !== undefined && Number.isFinite(options.max) ? Math.max(0, Math.floor(options.max)) : CHAT_LIMITS.historyMaxMessages;
  if (max === 0) return [];
  const lignes = await prisma.seoChatMessage.findMany({
    where: {
      conversationId,
      status: { not: "EN_COURS" },
      // Une réponse sans texte ET sans appel d'outil n'apporte rien au modèle.
      OR: [{ role: { not: "ASSISTANT" } }, { content: { not: "" } }, { toolCalls: { some: {} } }],
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: max,
    include: { toolCalls: { orderBy: [{ rank: "asc" }, { createdAt: "asc" }] } },
  });
  const chronologique = lignes.reverse();
  // Le fil envoyé au modèle ne commence jamais par une réponse de l'assistant.
  while (chronologique.length > 0 && roleSur(chronologique[0].role) === "ASSISTANT") chronologique.shift();
  return chronologique.map((l) => {
    const role = roleSur(l.role);
    return { role, content: l.content, toolCalls: role === "ASSISTANT" ? l.toolCalls.map(enAppel) : [] };
  });
}

// ── Appels d'outils ───────────────────────────────────────────

/** Statuts de départ autorisés pour atteindre `vers` : inversion de `CHAT_TOOL_CALL_TRANSITIONS` (source unique). */
function departsPour(vers: ChatToolCallStatus): ChatToolCallStatus[] {
  return CHAT_TOOL_CALL_STATUSES.filter((depart) => CHAT_TOOL_CALL_TRANSITIONS[depart].includes(vers));
}

type DonneesTransition = Parameters<PrismaClient["seoChatToolCall"]["updateMany"]>[0]["data"];

/** Conditions supplémentaires d'une transition, évaluées DANS la requête gardée elle-même (aucune fenêtre entre lecture et écriture). */
interface GardeTransition {
  /** L'appel doit appartenir à cette conversation. */
  conversationId?: string;
  /** L'appel doit avoir été créé à cette date ou après (délai de confirmation non dépassé). */
  creeDepuis?: Date;
  /** L'appel doit avoir été créé strictement avant cette date (périmé). */
  creeAvant?: Date;
}

/** Transition gardée d'un appel : met à jour seulement si le statut actuel permet d'aller vers `vers`. Null si refusée. */
async function transiter(
  prisma: PrismaClient,
  id: string,
  vers: ChatToolCallStatus,
  data: DonneesTransition,
  garde: GardeTransition = {},
): Promise<ChatToolCall | null> {
  const departs = departsPour(vers);
  if (departs.length === 0) return null;
  const creation = garde.creeDepuis || garde.creeAvant ? { createdAt: { ...(garde.creeDepuis ? { gte: garde.creeDepuis } : {}), ...(garde.creeAvant ? { lt: garde.creeAvant } : {}) } } : {};
  const { count } = await prisma.seoChatToolCall.updateMany({
    where: { id, status: { in: departs }, ...(garde.conversationId !== undefined ? { conversationId: garde.conversationId } : {}), ...creation },
    data: { ...data, status: vers },
  });
  if (count === 0) return null;
  const ligne = await prisma.seoChatToolCall.findUnique({ where: { id } });
  return ligne ? enAppel(ligne) : null;
}

/** Refus d'emblée d'un appel (avant toute analyse) : la ligne naît `ECHOUE`, jamais exécutable. */
export interface RefusAppelOutil {
  code: ChatToolErrorCode;
  /** Message du serveur (masqué, borné). */
  message: string;
  /** Texte rendu au modèle, stocké comme résultat (borné). */
  resultat: string;
}

/** Appel à journaliser : `statutInitial` demandé, OU refus d'emblée (`refus`, statut `ECHOUE`, prioritaire). L'un des deux est obligatoire. */
export interface EntreeAppelOutil {
  messageId: string;
  callId: string;
  rank?: number;
  toolName: string;
  kind: ChatToolKind;
  entrees: unknown;
  resume: string;
  statutInitial?: "A_CONFIRMER" | "EN_COURS";
  refus?: RefusAppelOutil | null;
  coutEstimeUsd?: number | null;
  siteId?: string | null;
}

/**
 * INVARIANT : seul le résultat de `evaluerConfirmation` (contrat.ts) autorise `statutInitial: "EN_COURS"` pour une ÉCRITURE (outil
 * d'écriture gratuit sans confirmation). Une écriture à confirmer est TOUJOURS enregistrée `A_CONFIRMER`. Le store ne le vérifie pas.
 *
 * `refus` (lot 7, outil non chargé) : la ligne est créée DIRECTEMENT `ECHOUE` (code, message, résultat, `finishedAt`), sans passer
 * par `A_CONFIRMER` ni `EN_COURS` : elle n'est jamais confirmable ni exécutable. Idempotence inchangée : une ligne déjà présente pour
 * (messageId, callId) est renvoyée telle quelle.
 */
export async function enregistrerAppelOutil(entree: EntreeAppelOutil, deps: DepsStore = {}): Promise<ChatToolCall> {
  const refus = entree.refus ?? null;
  if (!refus && entree.statutInitial !== "A_CONFIRMER" && entree.statutInitial !== "EN_COURS") {
    throw new Error("enregistrerAppelOutil : statut initial ou refus obligatoire");
  }
  const prisma = await clientDe(deps);
  const message = await prisma.seoChatMessage.findUnique({ where: { id: entree.messageId }, select: { conversationId: true } });
  if (!message) throw new ErreurStoreChat("MESSAGE_INTROUVABLE", "Ce message n'existe pas.");

  const cle = { messageId_callId: { messageId: entree.messageId, callId: entree.callId } };
  const existant = await prisma.seoChatToolCall.findUnique({ where: cle });
  if (existant) return enAppel(existant);

  const rank = entree.rank ?? (await prisma.seoChatToolCall.count({ where: { messageId: entree.messageId } }));
  // Refus d'emblée : aucune entrée conservée (`{}`), quelles que soient celles reçues.
  const serie = serialiserEntrees(refus ? {} : entree.entrees, limiteEntrees(entree.toolName));
  const maintenant = maintenantDe(deps);
  // Entrées refusées (secret, trop grandes, invalides) : la ligne est journalisée directement au statut ECHOUE, jamais exécutable.
  const echec = refus ? { code: refus.code, message: refus.message } : serie.ok ? null : { code: serie.code, message: serie.message };
  try {
    const ligne = await prisma.seoChatToolCall.create({
      data: {
        messageId: entree.messageId,
        conversationId: message.conversationId,
        callId: entree.callId,
        rank,
        toolName: messageSur(entree.toolName, 100),
        kind: entree.kind,
        inputsJson: serie.json,
        summary: messageSur(entree.resume, CHAT_LIMITS.toolSummaryMaxChars),
        status: echec ? "ECHOUE" : (entree.statutInitial ?? "ECHOUE"),
        errorCode: echec ? echec.code : null,
        errorMessage: echec ? messageSur(echec.message) : null,
        resultJson: refus ? bornerResultat(refus.resultat) : null,
        estimatedCostUsd: refus ? null : (entree.coutEstimeUsd ?? null),
        siteId: entree.siteId ?? null,
        createdAt: maintenant,
        finishedAt: echec ? maintenant : null,
      },
    });
    return enAppel(ligne);
  } catch (erreur) {
    // Course sur la contrainte unique (messageId, callId) : un autre enregistrement a gagné, on renvoie sa ligne.
    const gagnant = await prisma.seoChatToolCall.findUnique({ where: cle });
    if (gagnant) return enAppel(gagnant);
    throw erreur;
  }
}

/** Un appel par identifiant. `conversationId` (garde facultative) : null si l'appel appartient à une autre conversation. */
export async function lireAppelOutil(id: string, conversationId?: string | null, deps: DepsStore = {}): Promise<ChatToolCall | null> {
  const prisma = await clientDe(deps);
  const ligne = await prisma.seoChatToolCall.findUnique({ where: { id } });
  if (!ligne || (conversationId != null && ligne.conversationId !== conversationId)) return null;
  return enAppel(ligne);
}

export async function listerAppelsOutil(messageId: string, deps: DepsStore = {}): Promise<ChatToolCall[]> {
  const prisma = await clientDe(deps);
  const lignes = await prisma.seoChatToolCall.findMany({ where: { messageId }, orderBy: [{ rank: "asc" }, { createdAt: "asc" }, { id: "asc" }] });
  return lignes.map(enAppel);
}

export async function listerAppelsEnAttente(conversationId: string, deps: DepsStore = {}): Promise<ChatToolCall[]> {
  const prisma = await clientDe(deps);
  const lignes = await prisma.seoChatToolCall.findMany({
    where: { conversationId, status: "A_CONFIRMER" },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return lignes.map(enAppel);
}

/**
 * Conversations (parmi `conversationIds`) qui ont au moins un appel `A_CONFIRMER` NON périmé (créé depuis moins de
 * `confirmationTtlMs`). UNE seule requête groupée, jamais une par conversation.
 */
export async function conversationsAvecConfirmationEnAttente(conversationIds: readonly string[], deps: DepsStore = {}): Promise<Set<string>> {
  if (conversationIds.length === 0) return new Set();
  const prisma = await clientDe(deps);
  const limite = new Date(maintenantDe(deps).getTime() - CHAT_LIMITS.confirmationTtlMs);
  const lignes = await prisma.seoChatToolCall.groupBy({
    by: ["conversationId"],
    where: { conversationId: { in: [...conversationIds] }, status: "A_CONFIRMER", createdAt: { gte: limite } },
  });
  return new Set(lignes.map((l) => l.conversationId));
}

/**
 * A_CONFIRMER -> CONFIRME, atomique. `conversationId` est une garde OBLIGATOIRE : l'appel doit appartenir à cette conversation.
 * Le délai (`CHAT_LIMITS.confirmationTtlMs`) est vérifié dans la requête gardée : un appel périmé mais pas encore balayé n'est
 * jamais confirmé ; il passe EXPIRE et la fonction renvoie null. Null aussi si l'appel n'est plus A_CONFIRMER ou est inconnu.
 */
export async function confirmerAppelOutil(id: string, conversationId: string, deps: DepsStore = {}): Promise<ChatToolCall | null> {
  const prisma = await clientDe(deps);
  const ligne = await prisma.seoChatToolCall.findUnique({ where: { id }, select: { estimatedCostUsd: true, conversationId: true } });
  if (!ligne || ligne.conversationId !== conversationId) return null;
  const maintenant = maintenantDe(deps);
  const limite = new Date(maintenant.getTime() - CHAT_LIMITS.confirmationTtlMs);
  // Le coût estimé ne change jamais après l'enregistrement : le lire avant la transition gardée est sans risque.
  const confirme = await transiter(prisma, id, "CONFIRME", { confirmedAt: maintenant, confirmedCostCapUsd: ligne.estimatedCostUsd }, { conversationId, creeDepuis: limite });
  if (confirme) return confirme;
  // Périmé et pas encore balayé : on le marque expiré maintenant (même garde, sans effet s'il a déjà changé de statut).
  await transiter(
    prisma,
    id,
    "EXPIRE",
    { errorCode: "EXPIRE", errorMessage: MESSAGE_EXPIRE, finishedAt: maintenant },
    { conversationId, creeAvant: limite },
  );
  return null;
}

/**
 * A_CONFIRMER -> REFUSE. `conversationId` est une garde OBLIGATOIRE (l'appel doit appartenir à cette conversation). Même garde de
 * délai que `confirmerAppelOutil` : au-delà de `CHAT_LIMITS.confirmationTtlMs`, l'appel n'est pas refusé mais passe EXPIRE (null).
 */
export async function refuserAppelOutil(id: string, conversationId: string, deps: DepsStore = {}): Promise<ChatToolCall | null> {
  const prisma = await clientDe(deps);
  const maintenant = maintenantDe(deps);
  const limite = new Date(maintenant.getTime() - CHAT_LIMITS.confirmationTtlMs);
  const refuse = await transiter(
    prisma,
    id,
    "REFUSE",
    { errorCode: "REFUSE_PAR_UTILISATEUR", errorMessage: MESSAGE_REFUS, finishedAt: maintenant },
    { conversationId, creeDepuis: limite },
  );
  if (refuse) return refuse;
  await transiter(prisma, id, "EXPIRE", { errorCode: "EXPIRE", errorMessage: MESSAGE_EXPIRE, finishedAt: maintenant }, { conversationId, creeAvant: limite });
  return null;
}

export async function demarrerAppelOutil(id: string, deps: DepsStore = {}): Promise<ChatToolCall | null> {
  const prisma = await clientDe(deps);
  return transiter(prisma, id, "EN_COURS", {});
}

export async function cloreAppelOutil(
  id: string,
  bilan: {
    statut: "REUSSI" | "ECHOUE";
    resultat?: unknown;
    resume?: string;
    errorCode?: ChatToolErrorCode | null;
    errorMessage?: string | null;
    coutReelUsd?: number | null;
  },
  deps: DepsStore = {},
): Promise<ChatToolCall | null> {
  const prisma = await clientDe(deps);
  // Un échec sans code explicite reçoit le code générique ERREUR ; un `null` explicite est conservé tel quel.
  const code = bilan.errorCode === undefined ? (bilan.statut === "ECHOUE" ? "ERREUR" : null) : bilan.errorCode;
  return transiter(prisma, id, bilan.statut, {
    finishedAt: maintenantDe(deps),
    errorCode: code,
    ...(bilan.resultat !== undefined ? { resultJson: bornerResultat(bilan.resultat) } : {}),
    ...(bilan.resume !== undefined ? { summary: messageSur(bilan.resume, CHAT_LIMITS.toolSummaryMaxChars) } : {}),
    ...(bilan.errorMessage !== undefined ? { errorMessage: bilan.errorMessage === null ? null : messageSur(bilan.errorMessage) } : {}),
    ...(bilan.coutReelUsd !== undefined ? { actualCostUsd: bilan.coutReelUsd } : {}),
  });
}

export async function expirerConfirmations(options: { plusVieuxQueMs?: number } = {}, deps: DepsStore = {}): Promise<number> {
  const prisma = await clientDe(deps);
  const maintenant = maintenantDe(deps);
  const delai = options.plusVieuxQueMs ?? CHAT_LIMITS.confirmationTtlMs;
  const { count } = await prisma.seoChatToolCall.updateMany({
    where: { status: { in: departsPour("EXPIRE") }, createdAt: { lt: new Date(maintenant.getTime() - delai) } },
    data: { status: "EXPIRE", errorCode: "EXPIRE", errorMessage: MESSAGE_EXPIRE, finishedAt: maintenant },
  });
  return count;
}

// ── Réglage : plafond mensuel du chat ─────────────────────────

export async function lirePlafondChatUsd(deps: DepsStore = {}): Promise<number> {
  const prisma = await clientDe(deps);
  const ligne = await prisma.seoAiSettings.findUnique({ where: { id: ID_REGLAGE }, select: { chatMonthlyCapUsd: true } });
  return ligne?.chatMonthlyCapUsd ?? DEFAULT_CHAT_MONTHLY_CAP_USD;
}

export async function ecrirePlafondChatUsd(valeur: number | null, deps: DepsStore = {}): Promise<number> {
  const prisma = await clientDe(deps);
  if (valeur === null) {
    // Revenir au défaut : sans ligne, c'est déjà le cas (on n'en crée pas).
    await prisma.seoAiSettings.updateMany({ where: { id: ID_REGLAGE }, data: { chatMonthlyCapUsd: null } });
    return DEFAULT_CHAT_MONTHLY_CAP_USD;
  }
  if (!Number.isFinite(valeur) || valeur <= 0 || valeur > MAX_CHAT_MONTHLY_CAP_USD) {
    throw new ErreurStoreChat("PLAFOND_INVALIDE", `Le plafond doit être un nombre supérieur à 0 et au plus ${MAX_CHAT_MONTHLY_CAP_USD} $.`);
  }
  await prisma.seoAiSettings.upsert({
    where: { id: ID_REGLAGE },
    update: { chatMonthlyCapUsd: valeur },
    create: { id: ID_REGLAGE, chatMonthlyCapUsd: valeur },
  });
  return valeur;
}
