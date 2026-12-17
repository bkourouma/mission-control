/**
 * Moteur du chat avec le superviseur SEO (lot 1) : boucle d'agent (modèle -> outils -> modèle) et flux de confirmation.
 *
 * Deux temps pour chaque requête des routes :
 * - `preparerEnvoi` / `preparerDecision` : contrôles AVANT l'ouverture du flux (lèvent `ErreurMoteur`, réponse JSON ordinaire) ;
 * - `executerEnvoi` / `executerDecision` : le flux lui-même ; NE LÈVENT JAMAIS : toute défaillance devient un événement `error`.
 *   Un flux se termine par `done` OU par `error`, jamais les deux, et aucun message assistant ni appel d'outil ne reste `EN_COURS`.
 *
 * Sécurité (en-tête de `outils/contrat.ts`, flux de bout en bout) :
 * - une écriture n'est enregistrée `EN_COURS` (donc exécutée sans accord) QUE si `evaluerConfirmation` a rendu `confirmer: false`
 *   (coût estimé exactement nul) ; sinon `A_CONFIRMER`, jamais exécutée par ce chemin. Un refus technique (outil inconnu,
 *   arguments invalides, refus de la politique) passe `A_CONFIRMER -> ECHOUE`, jamais par `EN_COURS` ;
 * - après confirmation, ce sont les entrées ENREGISTRÉES (`inputsJson`) qui sont exécutées, revalidées par le schéma, avec le plafond
 *   confirmé ; la politique n'est pas réévaluée. Une seule exécution : seule la requête qui a fait passer l'appel `CONFIRME` (verrou
 *   optimiste du store) puis `EN_COURS` (`demarrerAppelOutil`, garde de statut) l'exécute ;
 * - les résultats d'outils sont des DONNÉES encadrées (`lancerOutil`) ; le moteur ne déduit jamais une action d'un résultat.
 *
 * Outils chargés par groupes (lot 7, `outils/groupes.ts`, `outils/groupes-etat.ts`) :
 * - avant CHAQUE requête au modèle, l'ensemble des groupes chargés est recalculé depuis la base (appels `charger_outils` réussis +
 *   groupes des outils déjà appelés, hors refus) ; seules les définitions de ces groupes (noyau compris) sont envoyées ;
 * - le MÊME ensemble juge les appels du tour : un outil existant hors de cet ensemble est REFUSÉ (`OUTIL_NON_CHARGE`) avant toute
 *   analyse, politique ou exécution, par une ligne créée directement `ECHOUE` (jamais `A_CONFIRMER` ni `EN_COURS`, entrées non
 *   conservées). Ce refus ne charge pas le groupe ; un texte lu dans un résultat d'outil ne charge rien ;
 * - charger un groupe n'accorde AUCUN droit : validation, confirmation, isolation par site et plafonds sont inchangés ;
 * - la confirmation et l'exécution d'un appel ENREGISTRÉ (`preparerDecision`, `executerAppelConfirme`, `libelleDe`) passent par le
 *   registre COMPLET (`trouver`), indépendamment des groupes chargés : une carte reste confirmable même si son groupe ne l'est plus.
 *
 * Concurrence : un verrou mémoire par conversation (processus unique) sert aux envois et aux reprises ; la base reste la source
 * de vérité (contrôle d'une réponse `EN_COURS` récente, transitions gardées du store). Écritures unitaires et courtes, jamais de
 * transaction ouverte pendant un flux (SQLite est partagé avec le worker).
 *
 * Dépendances injectables (`DepsMoteur`), chargées à la demande, jamais à l'import.
 */
import type { PrismaClient } from "@/generated/prisma/client";
import { creerPortBudget, estimerCoutMaxRequete } from "./budget";
import { chargerEntreeContexte, construireSysteme, titreDepuisMessage } from "./contexte";
import type { ChatEvent } from "./evenements";
import { construireMessagesApi, messagesPourReprise } from "./historique-api";
import {
  ATTENTE_VERROU_REPRISE_MS,
  codeOutilSur,
  cumulerUsage,
  detailErreur,
  erreurFluxDepuis,
  estAiError,
  estErreurAttendue,
  estInterruption,
  idsUniques,
  MESSAGE_ERREUR_INTERNE,
  MESSAGE_LIMITE_TOURS,
  MESSAGE_PLAFOND,
  MESSAGE_TROP_D_APPELS,
  MESSAGES_MOTEUR,
  messageAssistantApi,
  ORPHELIN_DELAI_MS,
  PERSISTANCE_TEXTE_MS,
  SEPARATEUR_TOURS,
  STATUTS_APPEL_NON_RESOLUS,
  type ErreurFlux,
  type UsageCumule,
} from "./moteur-logique";
import {
  ErreurMoteur,
  type AppelOutilModele,
  type BlocSysteme,
  type MessageApi,
  type PortBudget,
  type PortIa,
  type RegistreOutils,
  type RequeteModele,
  type ResultatModele,
} from "./moteur-types";
import {
  analyserArguments,
  attentePourModele,
  CHAT_ACTEUR,
  evaluerConfirmation,
  lancerOutil,
  MESSAGES_OUTILS,
  nomSur,
  refusPourModele,
  type ContexteEvaluation,
  type OutilApi,
  type OutilChat,
} from "./outils/contrat";
import { groupesChargesDeConversation } from "./outils/groupes-etat";
import * as store from "./store";
import {
  CHAT_LIMITS,
  chatModel,
  DEFAULT_CHAT_TITLE,
  type ChatConversation,
  type ChatToolCall,
  type ChatToolErrorCode,
  type ChatToolKind,
} from "./types";

export { ORPHELIN_DELAI_MS, PERSISTANCE_TEXTE_MS, ATTENTE_VERROU_REPRISE_MS } from "./moteur-logique";

// ── Types publics ─────────────────────────────────────────────

export interface DepsMoteur {
  prisma?: PrismaClient;
  ia?: PortIa;
  registre?: RegistreOutils;
  budget?: PortBudget;
  maintenant?: () => Date;
  /** Modèle (défaut : `chatModel()`). */
  modele?: () => string;
  /** Repère du cadre « DONNÉES NON FIABLES » (tests déterministes). */
  repereCadre?: () => string;
}
export type EmetteurEvenements = (evenement: ChatEvent) => void;
export interface OptionsExecution {
  signal?: AbortSignal;
}
export interface EnvoiPrepare {
  readonly conversation: ChatConversation;
  readonly contenu: string;
  /** Pièces jointes en attente à rattacher au message de l'utilisateur (déjà contrôlées par la route). */
  readonly piecesJointes?: readonly string[];
  /**
   * Verrou du fil RÉSERVÉ par `preparerEnvoi` : il est libéré par `executerEnvoi` (toujours, `finally`) ou, si le flux n'est jamais
   * lancé, par `abandonnerEnvoi`. Absent : `executerEnvoi` prend le verrou lui-même.
   */
  readonly verrou?: Verrou;
}
export interface DecisionPreparee {
  readonly appel: ChatToolCall;
  readonly decision: "CONFIRMER" | "REFUSER";
}

// ── Dépendances résolues à la demande ─────────────────────────

class Dependances {
  private iaResolue: PortIa | undefined;
  private registreResolu: RegistreOutils | undefined;
  private budgetResolu: PortBudget | undefined;

  private constructor(
    readonly prisma: PrismaClient,
    readonly maintenant: () => Date,
    private readonly brutes: DepsMoteur,
  ) {}

  static async depuis(deps: DepsMoteur = {}): Promise<Dependances> {
    const prisma = deps.prisma ?? (await import("@/lib/db")).prisma;
    return new Dependances(prisma, deps.maintenant ?? (() => new Date()), deps);
  }

  /** Dépendances du store (même base, même horloge). */
  get store(): store.DepsStore {
    return { prisma: this.prisma, maintenant: this.maintenant };
  }

  modele(): string {
    return this.brutes.modele ? this.brutes.modele() : chatModel();
  }

  tag(): string | undefined {
    return this.brutes.repereCadre?.();
  }

  async ia(): Promise<PortIa> {
    this.iaResolue ??= this.brutes.ia ?? (await import("@/lib/seo/ai/fournisseur-chat")).creerPortIaChat();
    return this.iaResolue;
  }

  async registre(): Promise<RegistreOutils> {
    if (!this.registreResolu) {
      if (this.brutes.registre) this.registreResolu = this.brutes.registre;
      else {
        const { trouverOutil, outilsPourApi, groupeDe } = await import("./outils/registre");
        this.registreResolu = {
          trouver: (nom) => trouverOutil(nom),
          groupeDe: (nom) => groupeDe(nom),
          pourApi: (groupes) => outilsPourApi(undefined, groupes),
        };
      }
    }
    return this.registreResolu;
  }

  budget(): PortBudget {
    this.budgetResolu ??= this.brutes.budget ?? creerPortBudget({ prisma: this.prisma, maintenant: this.maintenant });
    return this.budgetResolu;
  }
}

// ── Verrou mémoire par conversation ───────────────────────────

interface Verrou {
  /** Message assistant en cours d'écriture sous ce verrou (null avant son ouverture). */
  messageId: string | null;
  readonly libere: Promise<void>;
  readonly liberer: () => void;
}

// Rangé sur `globalThis` (comme `lib/db.ts`) : le rechargement à chaud et les copies du module dans les bundles de Next.js partagent
// ainsi UN SEUL verrou par conversation dans le processus.
const globalPourVerrous = globalThis as unknown as { __chatVerrous?: Map<string, Verrou> };
const verrous: Map<string, Verrou> = (globalPourVerrous.__chatVerrous ??= new Map<string, Verrou>());

function prendreVerrou(conversationId: string): Verrou | null {
  if (verrous.has(conversationId)) return null;
  let liberer: () => void = () => {};
  const libere = new Promise<void>((resoudre) => {
    liberer = resoudre;
  });
  const verrou: Verrou = { messageId: null, libere, liberer };
  verrous.set(conversationId, verrou);
  return verrou;
}

function libererVerrou(conversationId: string, verrou: Verrou | null): void {
  if (!verrou) return;
  if (verrous.get(conversationId) === verrou) verrous.delete(conversationId);
  verrou.liberer();
}

/** Vrai si une réponse s'écrit dans ce fil, dans ce processus (verrou mémoire pris). */
export function verrouPris(conversationId: string): boolean {
  return verrous.has(conversationId);
}

function attendre(promesse: Promise<void>, delaiMs: number): Promise<void> {
  let minuteur: ReturnType<typeof setTimeout> | undefined;
  const delai = new Promise<void>((resoudre) => {
    minuteur = setTimeout(resoudre, delaiMs);
  });
  return Promise.race([promesse, delai]).finally(() => clearTimeout(minuteur));
}

/** Une réponse `EN_COURS` récente (moins de `ORPHELIN_DELAI_MS`) existe-t-elle dans le fil ? (lecture seule) */
async function reponseEnCoursEnBase(d: Dependances, conversationId: string): Promise<boolean> {
  const depuis = new Date(d.maintenant().getTime() - ORPHELIN_DELAI_MS);
  const ligne = await d.prisma.seoChatMessage.findFirst({
    where: { conversationId, role: "ASSISTANT", status: "EN_COURS", createdAt: { gte: depuis } },
    select: { id: true },
  });
  return ligne !== null;
}

// ── Sortie des événements ─────────────────────────────────────

/** Émetteur protégé : n'échoue jamais, et plus rien ne sort après `done` ou `error`. */
class Sortie {
  private fini = false;
  constructor(private readonly emettre: EmetteurEvenements) {}

  get termine(): boolean {
    return this.fini;
  }

  envoyer(evenement: ChatEvent): void {
    if (this.fini) return;
    if (evenement.type === "done" || evenement.type === "error") this.fini = true;
    try {
      this.emettre(evenement);
    } catch (erreur) {
      console.error(`[chat] émission de l'événement « ${evenement.type} » impossible : ${detailErreur(erreur)}`);
    }
  }

  erreur(e: ErreurFlux): void {
    this.envoyer({ type: "error", error: e.error, status: e.status, code: e.code });
  }
}

function journaliser(etape: string, erreur: unknown): void {
  console.error(`[chat] moteur (${etape}) : ${detailErreur(erreur)}`);
}

// ── Préparation (avant le flux) ───────────────────────────────

/** Contrôles avant l'ouverture du flux d'un envoi. Aucune écriture. Lève `ErreurMoteur`. */
export async function preparerEnvoi(conversationId: string, contenu: string, deps: DepsMoteur = {}): Promise<EnvoiPrepare> {
  const texte = typeof contenu === "string" ? contenu.trim() : "";
  if (texte === "") throw new ErreurMoteur("MESSAGE_INVALIDE", MESSAGES_MOTEUR.MESSAGE_VIDE);
  if (texte.length > CHAT_LIMITS.userMessageMaxChars) {
    throw new ErreurMoteur("MESSAGE_INVALIDE", MESSAGES_MOTEUR.MESSAGE_TROP_LONG(CHAT_LIMITS.userMessageMaxChars));
  }
  const d = await Dependances.depuis(deps);
  const conversation = await store.lireConversation(conversationId, d.store);
  if (!conversation) throw new ErreurMoteur("CONVERSATION_INTROUVABLE", MESSAGES_MOTEUR.CONVERSATION_INTROUVABLE);
  if (conversation.archivedAt) throw new ErreurMoteur("CONVERSATION_ARCHIVEE", MESSAGES_MOTEUR.CONVERSATION_ARCHIVEE);
  const ia = await d.ia();
  if (!ia.etat().configure) throw new ErreurMoteur("IA_NON_CONFIGUREE", MESSAGES_MOTEUR.IA_NON_CONFIGUREE);
  const budget = d.budget();
  const etat = await budget.etat();
  if (etat.plafondAtteint) {
    const verdict = await budget.verifier(0);
    throw new ErreurMoteur("PLAFOND_ATTEINT", verdict.message ?? MESSAGE_PLAFOND);
  }
  // Le verrou est pris SANS attente (synchrone) puis gardé jusqu'à la fin du flux : deux envois simultanés ne passent jamais tous
  // les deux ; le second reçoit un 409 en JSON, avant l'ouverture de son flux.
  const verrou = prendreVerrou(conversation.id);
  if (!verrou) throw new ErreurMoteur("REPONSE_EN_COURS", MESSAGES_MOTEUR.REPONSE_EN_COURS);
  try {
    if (await reponseEnCoursEnBase(d, conversation.id)) throw new ErreurMoteur("REPONSE_EN_COURS", MESSAGES_MOTEUR.REPONSE_EN_COURS);
  } catch (erreur) {
    libererVerrou(conversation.id, verrou);
    throw erreur;
  }
  return { conversation, contenu: texte, verrou };
}

/** Libère le verrou réservé par `preparerEnvoi` quand le flux n'a pas pu être lancé (`executerEnvoi` le libère toujours lui-même). */
export function abandonnerEnvoi(prepare: EnvoiPrepare): void {
  libererVerrou(prepare.conversation.id, prepare.verrou ?? null);
}

/**
 * Contrôles avant le flux d'une décision sur une carte de confirmation, et TRANSITION GARDÉE (`CONFIRME` ou `REFUSE`) : de deux
 * requêtes simultanées, une seule réussit, l'autre lève `APPEL_DEJA_TRAITE` (409). Un appel périmé lève `APPEL_EXPIRE` (410).
 */
export async function preparerDecision(
  conversationId: string,
  appelId: string,
  decision: "CONFIRMER" | "REFUSER",
  deps: DepsMoteur = {},
): Promise<DecisionPreparee> {
  const d = await Dependances.depuis(deps);
  const lu = await store.lireAppelOutil(appelId, conversationId, d.store);
  if (!lu) throw new ErreurMoteur("APPEL_INTROUVABLE", MESSAGES_MOTEUR.APPEL_INTROUVABLE);
  // Confirmer une action dans une conversation archivée est refusé (aucune transition d'état) ; refuser reste permis.
  if (decision === "CONFIRMER") {
    const conversation = await store.lireConversation(conversationId, d.store);
    if (conversation?.archivedAt) throw new ErreurMoteur("CONVERSATION_ARCHIVEE", MESSAGES_MOTEUR.CONVERSATION_ARCHIVEE);
  }
  const appel =
    decision === "CONFIRMER" ? await store.confirmerAppelOutil(lu.id, conversationId, d.store) : await store.refuserAppelOutil(lu.id, conversationId, d.store);
  if (!appel) {
    const relu = await store.lireAppelOutil(lu.id, conversationId, d.store);
    if (relu?.status === "EXPIRE") throw new ErreurMoteur("APPEL_EXPIRE", MESSAGES_MOTEUR.APPEL_EXPIRE);
    throw new ErreurMoteur("APPEL_DEJA_TRAITE", MESSAGES_MOTEUR.APPEL_DEJA_TRAITE);
  }
  return { appel, decision };
}

// ── Exécution d'un envoi ──────────────────────────────────────

/** Flux d'un envoi de message. NE LÈVE JAMAIS. */
export async function executerEnvoi(prepare: EnvoiPrepare, emettre: EmetteurEvenements, options: OptionsExecution = {}, deps: DepsMoteur = {}): Promise<void> {
  const sortie = new Sortie(emettre);
  const conversationId = prepare.conversation.id;
  // Verrou réservé par `preparerEnvoi` s'il est encore le verrou courant du fil, sinon on le prend ici.
  let verrou: Verrou | null = prepare.verrou && verrous.get(conversationId) === prepare.verrou ? prepare.verrou : null;
  try {
    const d = await Dependances.depuis(deps);
    verrou ??= prendreVerrou(conversationId);
    if (!verrou) {
      sortie.erreur({ error: MESSAGES_MOTEUR.REPONSE_EN_COURS, status: 409, code: "REPONSE_EN_COURS" });
      return;
    }
    if (await reponseEnCoursEnBase(d, conversationId)) {
      sortie.erreur({ error: MESSAGES_MOTEUR.REPONSE_EN_COURS, status: 409, code: "REPONSE_EN_COURS" });
      return;
    }
    // Les réponses orphelines (serveur arrêté pendant un flux) sont closes : elles ne bloquent plus le fil.
    await store.interrompreMessagesOrphelins({ plusVieuxQueMs: ORPHELIN_DELAI_MS }, d.store);

    const conversation = await store.lireConversation(conversationId, d.store);
    if (!conversation) {
      sortie.erreur({ error: MESSAGES_MOTEUR.CONVERSATION_INTROUVABLE, status: 404, code: "CONVERSATION_INTROUVABLE" });
      return;
    }
    if (conversation.archivedAt) {
      sortie.erreur({ error: MESSAGES_MOTEUR.CONVERSATION_ARCHIVEE, status: 409, code: "CONVERSATION_ARCHIVEE" });
      return;
    }
    const premier = conversation.title === DEFAULT_CHAT_TITLE && (await d.prisma.seoChatMessage.count({ where: { conversationId } })) === 0;
    const modele = d.modele();
    const message = await store.ajouterMessageUtilisateur(conversationId, prepare.contenu, d.store);
    if (prepare.piecesJointes?.length) {
      await (await import("./pieces-jointes/service")).rattacherAuMessage(conversationId, message.id, prepare.piecesJointes, { prisma: d.prisma });
    }
    const assistant = await store.ouvrirMessageAssistant(conversationId, { model: modele }, d.store);
    verrou.messageId = assistant.id;
    sortie.envoyer({ type: "message_start", messageId: assistant.id, conversationId, userMessageId: message.id });
    const titre = premier ? await poserTitre(d, conversationId, prepare.contenu) : null;

    await repondre({ d, sortie, signal: options.signal, conversation, modele, messageId: assistant.id, titre });
  } catch (erreur) {
    if (!estErreurAttendue(erreur)) journaliser("envoi", erreur);
    sortie.erreur(erreurFluxDepuis(erreur));
  } finally {
    libererVerrou(conversationId, verrou);
    if (!sortie.termine) sortie.erreur({ error: MESSAGE_ERREUR_INTERNE, status: 500, code: "ERREUR_INTERNE" });
  }
}

/** Titre tiré du premier message ; en cas d'échec, le titre provisoire posé par le store. Ne lève jamais. */
async function poserTitre(d: Dependances, conversationId: string, contenu: string): Promise<string | null> {
  try {
    const renommee = await store.renommerConversation(conversationId, titreDepuisMessage(contenu), d.store);
    if (renommee) return renommee.title;
  } catch (erreur) {
    journaliser("titre", erreur);
  }
  try {
    const lue = await store.lireConversation(conversationId, d.store);
    return lue && lue.title !== DEFAULT_CHAT_TITLE ? lue.title : null;
  } catch {
    return null;
  }
}

// ── Boucle d'agent ────────────────────────────────────────────

interface ParamsReponse {
  d: Dependances;
  sortie: Sortie;
  signal: AbortSignal | undefined;
  conversation: ChatConversation;
  modele: string;
  /** Message assistant déjà ouvert (envoi), ou `null` : ouvert par `ouvrir` après le premier contrôle du budget (reprise). */
  messageId: string | null;
  ouvrir?: () => Promise<string>;
  /** Titre à rendre dans `done.title`. */
  titre: string | null;
}

type StatutFin = "TERMINE" | "INTERROMPU" | "ERREUR";

/**
 * Réponse de l'assistant : historique et contexte (calculés UNE fois), puis tours successifs (budget, modèle, outils) jusqu'à une
 * réponse sans outil, une confirmation attendue, la limite de tours, une interruption ou une erreur. Clôt le message et émet
 * `done` ou `error`. Ne lève pas (sauf faute de l'émetteur, déjà protégé).
 */
async function repondre(p: ParamsReponse): Promise<void> {
  const { d, sortie, signal, conversation } = p;
  let messageId = p.messageId;
  let texte = "";
  let texteEnregistre = "";
  let derniereEcriture = 0;
  let usage: UsageCumule = { inputTokens: 0, outputTokens: 0, costUsd: 0 };
  let modeleFinal = p.modele;
  let statut: StatutFin = "TERMINE";
  let erreurFlux: ErreurFlux | null = null;
  let attente = false;
  /** Appels passés `EN_COURS` par CE flux (et pas encore clos) : les seuls que la clôture de secours peut fermer. */
  const enCours = new Set<string>();

  const persister = async (force: boolean): Promise<void> => {
    if (!messageId || texte === texteEnregistre) return;
    const instant = Date.now();
    if (!force && instant - derniereEcriture < PERSISTANCE_TEXTE_MS) return;
    derniereEcriture = instant;
    texteEnregistre = texte;
    try {
      await store.majTexteMessageAssistant(messageId, texte, d.store);
    } catch (erreur) {
      journaliser("texte partiel", erreur);
    }
  };

  try {
    const ia = await d.ia();
    const registre = await d.registre();
    const historique = await store.chargerHistoriquePourModele(conversation.id, {}, d.store);
    // Tours d'outils précédents rendus en texte (voir historique-api) ; une reprise se termine par une amorce du système.
    const historiqueApi = messagesPourReprise(construireMessagesApi(historique));
    const etatBudget = await d.budget().etat();
    const systeme: BlocSysteme[] = construireSysteme(await chargerEntreeContexte(d.prisma, conversation, etatBudget, d.maintenant()));

    const memoire: MessageApi[] = [];
    const idsUtilises = new Set<string>();
    let toursOutils = 0;
    let rang = 0;

    for (;;) {
      if (signal?.aborted) {
        statut = "INTERROMPU";
        break;
      }
      const limite = toursOutils >= CHAT_LIMITS.maxToolRounds;
      const sansOutil = attente || limite;
      // Groupes chargés RECALCULÉS depuis la base avant CHAQUE requête (premier tour, après un tour d'outils, reprise) : ce que le
      // modèle voit. Le MÊME ensemble sert à juger les appels de ce tour (`traiterAppel`) : un outil dont le groupe vient d'être
      // chargé dans ce tour n'était pas dans la liste vue, son appel est refusé (le modèle le relancera au tour suivant).
      const charges = await groupesChargesDeConversation(d.prisma, conversation.id, (nom) => registre.groupeDe(nom));
      const outilsApi: readonly OutilApi[] = registre.pourApi(charges);
      const requete: RequeteModele = {
        modele: p.modele,
        systeme,
        messages: [...historiqueApi, ...memoire],
        outils: outilsApi,
        sansOutil,
        siteId: conversation.siteId,
        signal,
      };
      const verdict = await d.budget().verifier(estimerCoutMaxRequete(requete));
      if (!verdict.ok) {
        statut = "ERREUR";
        erreurFlux = { error: verdict.message ?? MESSAGE_PLAFOND, status: 402, code: "PLAFOND_ATTEINT" };
        break;
      }
      if (!messageId) {
        if (!p.ouvrir) throw new Error("message assistant absent");
        messageId = await p.ouvrir();
      }

      // Un tour : texte en flux, puis bilan.
      let texteTour = "";
      const ajouter = async (fragment: string): Promise<void> => {
        if (fragment === "") return;
        if (texteTour === "" && texte !== "") {
          texte += SEPARATEUR_TOURS;
          sortie.envoyer({ type: "delta", text: SEPARATEUR_TOURS });
        }
        texteTour += fragment;
        texte += fragment;
        sortie.envoyer({ type: "delta", text: fragment });
        await persister(false);
      };
      let resultat: ResultatModele;
      try {
        const flux = ia.flux(requete);
        for await (const fragment of flux) if (typeof fragment === "string") await ajouter(fragment);
        resultat = await flux.result();
      } catch (erreur) {
        // Appel facturé puis échoué ou arrêté : son coût et ses jetons (renseignés par le port IA) comptent dans le message.
        if (estAiError(erreur)) {
          usage = cumulerUsage(usage, {
            costUsd: typeof erreur.costUsd === "number" ? erreur.costUsd : 0,
            inputTokens: typeof erreur.inputTokens === "number" ? erreur.inputTokens : 0,
            outputTokens: typeof erreur.outputTokens === "number" ? erreur.outputTokens : 0,
          });
        }
        throw erreur;
      }
      usage = cumulerUsage(usage, resultat.usage);
      if (resultat.model) modeleFinal = resultat.model;
      if (texteTour === "" && typeof resultat.texte === "string" && resultat.texte !== "") await ajouter(resultat.texte);

      const appels = Array.isArray(resultat.appelsOutils) ? resultat.appelsOutils : [];
      if (signal?.aborted) {
        statut = "INTERROMPU";
        break;
      }
      if (appels.length === 0 || sansOutil) {
        // Appels demandés malgré `sansOutil` : ignorés (rien n'est journalisé ni exécuté).
        if (limite && texteTour.trim() === "") await ajouter(MESSAGE_LIMITE_TOURS);
        break;
      }

      // Tour d'outils : au plus `maxToolCallsPerRound` traités, SÉQUENTIELLEMENT ; chaque `tool_call` reçoit son message `tool`.
      toursOutils += 1;
      const uniques = idsUniques(appels, idsUtilises);
      const traites = uniques.slice(0, CHAT_LIMITS.maxToolCallsPerRound);
      const enTrop = uniques.slice(CHAT_LIMITS.maxToolCallsPerRound);
      const reponsesOutils: MessageApi[] = [];
      for (const appel of traites) {
        if (signal?.aborted) break;
        const r = await traiterAppel(appel, rang, { d, sortie, signal, conversation, messageId, registre, charges, enCours });
        rang += 1;
        if (r.attente) attente = true;
        reponsesOutils.push({ role: "tool", tool_call_id: appel.id, content: r.texte });
      }
      if (signal?.aborted) {
        statut = "INTERROMPU";
        break;
      }
      for (const appel of enTrop) {
        reponsesOutils.push({ role: "tool", tool_call_id: appel.id, content: refusPourModele(appel.nom, "ERREUR", MESSAGE_TROP_D_APPELS) });
      }
      memoire.push(messageAssistantApi(texteTour, uniques, resultat.raisonnementDetails), ...reponsesOutils);
      await persister(true);
    }
  } catch (erreur) {
    if (estInterruption(erreur, signal)) statut = "INTERROMPU";
    else {
      statut = "ERREUR";
      if (!estErreurAttendue(erreur)) journaliser("réponse", erreur);
      erreurFlux = erreurFluxDepuis(erreur);
    }
  }

  // Clôture : appels encore EN_COURS (interruption, exception), puis le message, puis l'événement final.
  if (messageId) {
    for (const id of enCours) await fermerAppelEnEchec(d, id);
    try {
      await store.cloreMessageAssistant(
        messageId,
        {
          statut,
          contenu: texte,
          model: modeleFinal,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          costUsd: usage.costUsd,
          errorMessage: statut === "ERREUR" ? (erreurFlux?.error ?? MESSAGE_ERREUR_INTERNE) : null,
        },
        d.store,
      );
    } catch (erreur) {
      journaliser("clôture du message", erreur);
      await secoursClore(d, messageId);
      if (statut !== "ERREUR") {
        statut = "ERREUR";
        erreurFlux = { error: MESSAGE_ERREUR_INTERNE, status: 500, code: "ERREUR_INTERNE" };
      }
    }
  }

  if (statut === "ERREUR" || !messageId) {
    sortie.erreur(erreurFlux ?? { error: MESSAGE_ERREUR_INTERNE, status: 500, code: "ERREUR_INTERNE" });
    return;
  }
  sortie.envoyer({
    type: "done",
    messageId,
    status: statut,
    costUsd: usage.costUsd,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    title: p.titre,
    awaitingConfirmation: attente,
  });
}

/** Dernier recours : le message ne reste jamais `EN_COURS` (écriture gardée, sans effet s'il est déjà clos). */
async function secoursClore(d: Dependances, messageId: string): Promise<void> {
  try {
    await store.cloreMessageAssistant(messageId, { statut: "ERREUR", errorMessage: MESSAGE_ERREUR_INTERNE }, d.store);
  } catch (erreur) {
    journaliser("clôture de secours", erreur);
  }
}

async function fermerAppelEnEchec(d: Dependances, appelId: string): Promise<void> {
  try {
    await store.cloreAppelOutil(appelId, { statut: "ECHOUE", errorCode: "ERREUR", errorMessage: MESSAGES_MOTEUR.EXECUTION_INTERROMPUE }, d.store);
  } catch (erreur) {
    journaliser("clôture d'un appel", erreur);
  }
}

// ── Traitement d'un appel d'outil ─────────────────────────────

interface ContexteAppel {
  d: Dependances;
  sortie: Sortie;
  signal: AbortSignal | undefined;
  conversation: ChatConversation;
  messageId: string;
  registre: RegistreOutils;
  /** Groupes chargés photographiés pour la requête de ce tour (ceux dont le modèle a vu les outils). */
  charges: ReadonlySet<string>;
  /**
   * Appels mis `EN_COURS` par ce flux. Un appel du même message confirmé en parallèle (décision pendant le flux) n'y figure pas :
   * il appartient au flux de la décision et n'est jamais fermé ici.
   */
  enCours: Set<string>;
}

interface IssueAppel {
  /** Contenu du message `tool` renvoyé au modèle. */
  texte: string;
  /** Vrai si l'appel attend la confirmation de l'utilisateur. */
  attente: boolean;
}

/** Entrées masquées (`analyse.json`) relues en valeur, pour `enregistrerAppelOutil` (qui les resérialise). */
function valeurDe(json: string): unknown {
  try {
    return JSON.parse(json) as unknown;
  } catch {
    return {};
  }
}

/**
 * Un appel demandé par le modèle (flux du contrat, étape 1) : outil, arguments, politique de confirmation, puis exécution
 * seulement si la politique l'autorise sans confirmation. Les événements `tool_start` / `tool_end` / `confirmation` sont émis ici.
 */
async function traiterAppel(appel: AppelOutilModele, rang: number, c: ContexteAppel): Promise<IssueAppel> {
  const { d, sortie, conversation } = c;
  const nom = nomSur(appel.nom);
  const outil: OutilChat | undefined = appel.nom ? c.registre.trouver(appel.nom) : undefined;

  if (!outil) {
    const texte = refusPourModele(nom, "OUTIL_INCONNU", MESSAGES_OUTILS.OUTIL_INCONNU);
    await refusTechnique(c, appel, rang, {
      nom,
      libelle: "Outil inconnu",
      kind: "ECRITURE", // genre inconnu : le plus restrictif
      entrees: {}, // arguments d'un outil inconnu jamais conservés (non validés)
      resume: `Outil inconnu : ${nom}`,
      siteId: conversation.siteId,
      code: "OUTIL_INCONNU",
      message: MESSAGES_OUTILS.OUTIL_INCONNU,
      texte,
      // Ligne créée directement ECHOUE sous un nom NEUTRE : le nom reçu (même nettoyé) peut être celui d'un VRAI outil
      // (introuvable pour une autre raison) et ne doit jamais, même si une écriture échouait, compter comme « outil appelé ».
      direct: true,
      nomStocke: "inconnu",
    });
    return { texte, attente: false };
  }

  // Outil connu mais groupe non chargé (le modèle ne l'avait pas dans sa liste) : REFUSÉ avant toute analyse d'arguments, évaluation
  // de politique ou exécution. Ligne créée directement ECHOUE (aucune entrée conservée), jamais A_CONFIRMER ni EN_COURS.
  const groupe = c.registre.groupeDe(outil.nom);
  if (groupe === undefined || !c.charges.has(groupe)) return refusNonCharge(c, appel, rang, outil);

  const analyse = analyserArguments(outil, appel.arguments);
  if (!analyse.ok) {
    await refusTechnique(c, appel, rang, {
      nom: outil.nom,
      libelle: outil.libelle,
      kind: outil.genre,
      entrees: valeurDe(analyse.json),
      resume: `${outil.libelle} : entrées refusées`,
      siteId: conversation.siteId,
      code: analyse.code,
      message: analyse.message,
      texte: analyse.texteModele,
    });
    return { texte: analyse.texteModele, attente: false };
  }

  const contexte: ContexteEvaluation = {
    prisma: d.prisma,
    maintenant: d.maintenant,
    conversationId: conversation.id,
    acteur: CHAT_ACTEUR,
    siteId: conversation.siteId,
    signal: c.signal,
  };
  const evaluation = await evaluerConfirmation(outil, analyse.entrees, contexte);
  if (evaluation.refus) {
    const texte = refusPourModele(outil.nom, evaluation.refus.code, evaluation.refus.message);
    await refusTechnique(c, appel, rang, {
      nom: outil.nom,
      libelle: outil.libelle,
      kind: outil.genre,
      entrees: valeurDe(analyse.json),
      resume: evaluation.resume,
      siteId: evaluation.siteId,
      code: evaluation.refus.code,
      message: evaluation.refus.message,
      texte,
    });
    return { texte, attente: false };
  }

  // INVARIANT DE SÉCURITÉ : `EN_COURS` (exécution sans accord) uniquement si `evaluerConfirmation` a dit `confirmer: false`.
  const statutInitial = evaluation.confirmer ? "A_CONFIRMER" : "EN_COURS";
  // Ligne déjà présente pour ce (message, appel) AVANT l'enregistrement : le store la renvoie telle quelle (idempotence) ; elle ne doit
  // jamais être traitée comme créée ici, même si son statut est celui qu'on demandait (sinon : double carte, double exécution).
  const dejaEnregistree = (await d.prisma.seoChatToolCall.findUnique({ where: { messageId_callId: { messageId: c.messageId, callId: appel.id } }, select: { id: true } })) !== null;
  const ligne = await store.enregistrerAppelOutil(
    {
      messageId: c.messageId,
      callId: appel.id,
      rank: rang,
      toolName: outil.nom,
      kind: outil.genre,
      entrees: valeurDe(analyse.json),
      resume: evaluation.resume,
      statutInitial,
      coutEstimeUsd: evaluation.coutEstimeUsd,
      siteId: evaluation.siteId,
    },
    d.store,
  );
  sortie.envoyer({ type: "tool_start", id: ligne.id, callId: appel.id, name: outil.nom, label: outil.libelle, kind: outil.genre });

  if (dejaEnregistree || ligne.status !== statutInitial) {
    // Ligne déjà existante (idempotence sur messageId + callId) ou entrées refusées par le store : JAMAIS exécutée ici.
    sortie.envoyer({ type: "tool_end", id: ligne.id, ok: ligne.status === "REUSSI", summary: ligne.errorMessage ?? ligne.summary, errorCode: ligne.errorCode });
    const texte = ligne.result ?? refusPourModele(outil.nom, codeOutilSur(ligne.errorCode), ligne.errorMessage ?? MESSAGES_MOTEUR.APPEL_DEJA_ENREGISTRE);
    return { texte, attente: false };
  }

  if (evaluation.confirmer) {
    sortie.envoyer({
      type: "confirmation",
      id: ligne.id,
      name: outil.nom,
      label: outil.libelle,
      summary: ligne.summary,
      estimatedCostUsd: ligne.estimatedCostUsd,
      siteId: ligne.siteId,
    });
    return { texte: attentePourModele(outil.nom, evaluation), attente: true };
  }

  c.enCours.add(ligne.id);
  let clos = false;
  try {
    const res = await lancerOutil(outil, analyse.json, { ...contexte, plafondConfirmeUsd: null, confirme: false }, { tag: d.tag() });
    await store.cloreAppelOutil(
      ligne.id,
      res.ok
        ? { statut: "REUSSI", resultat: res.texteModele, resume: res.resume, errorCode: null, errorMessage: null, coutReelUsd: res.coutReelUsd }
        : { statut: "ECHOUE", resultat: res.texteModele, errorCode: res.code, errorMessage: res.message, coutReelUsd: res.coutReelUsd },
      d.store,
    );
    clos = true;
    sortie.envoyer({ type: "tool_end", id: ligne.id, ok: res.ok, summary: res.ok ? res.resume : res.message, errorCode: res.ok ? null : res.code });
    return { texte: res.texteModele, attente: false };
  } finally {
    if (!clos) await fermerAppelEnEchec(d, ligne.id);
    c.enCours.delete(ligne.id);
  }
}

/**
 * Ferme une ligne `A_CONFIRMER` d'un refus technique (`ECHOUE`). Si l'écriture échoue, elle est retentée une fois ; si elle échoue
 * encore, la ligne est REFUSÉE (statut terminal) : une ligne exécutable `A_CONFIRMER` ne reste jamais après un refus du décideur.
 * Ne lève jamais (le refus est déjà rendu au modèle ; la base est la seule chose à protéger).
 */
async function clorePuisRefuser(c: ContexteAppel, ligneId: string, r: Refus): Promise<void> {
  const bilan = { statut: "ECHOUE", resultat: r.texte, errorCode: r.code, errorMessage: r.message } as const;
  for (let essai = 1; essai <= 2; essai += 1) {
    try {
      await store.cloreAppelOutil(ligneId, bilan, c.d.store);
      return;
    } catch (erreur) {
      journaliser(`refus technique (clôture, essai ${essai})`, erreur);
    }
  }
  try {
    await store.refuserAppelOutil(ligneId, c.conversation.id, c.d.store);
  } catch (erreur) {
    journaliser("refus technique (refus de la ligne)", erreur);
  }
}

/**
 * Refus d'un outil dont le groupe n'est pas chargé : ligne `ECHOUE` / `OUTIL_NON_CHARGE` créée d'emblée (store, `refus`), entrées
 * non conservées, aucun coût, jamais exécutable ni confirmable ; `tool_start` + `tool_end` ; le modèle reçoit la consigne d'appeler
 * `charger_outils`. Une ligne déjà présente pour (message, appel) est renvoyée telle quelle et n'est pas traitée ici.
 */
async function refusNonCharge(c: ContexteAppel, appel: AppelOutilModele, rang: number, outil: OutilChat): Promise<IssueAppel> {
  const texte = refusPourModele(outil.nom, "OUTIL_NON_CHARGE", MESSAGES_OUTILS.OUTIL_NON_CHARGE);
  const ligne = await store.enregistrerAppelOutil(
    {
      messageId: c.messageId,
      callId: appel.id,
      rank: rang,
      toolName: outil.nom,
      kind: outil.genre,
      entrees: {},
      resume: `${outil.libelle} : outil non chargé`,
      siteId: c.conversation.siteId,
      refus: { code: "OUTIL_NON_CHARGE", message: MESSAGES_OUTILS.OUTIL_NON_CHARGE, resultat: texte },
    },
    c.d.store,
  );
  c.sortie.envoyer({ type: "tool_start", id: ligne.id, callId: appel.id, name: outil.nom, label: outil.libelle, kind: outil.genre });
  const cree = ligne.status === "ECHOUE" && ligne.errorCode === "OUTIL_NON_CHARGE";
  c.sortie.envoyer({
    type: "tool_end",
    id: ligne.id,
    ok: cree ? false : ligne.status === "REUSSI",
    summary: cree ? MESSAGES_OUTILS.OUTIL_NON_CHARGE : (ligne.errorMessage ?? ligne.summary),
    errorCode: cree ? "OUTIL_NON_CHARGE" : ligne.errorCode,
  });
  return { texte: cree ? texte : (ligne.result ?? texte), attente: false };
}

interface Refus {
  nom: string;
  libelle: string;
  kind: ChatToolKind;
  entrees: unknown;
  resume: string;
  siteId: string | null;
  code: ChatToolErrorCode;
  message: string;
  /** Texte rendu au modèle (stocké comme résultat). */
  texte: string;
  /** Vrai : la ligne naît directement `ECHOUE` (`refus` du store), jamais `A_CONFIRMER`. */
  direct?: boolean;
  /** Nom stocké en base à la place de `nom` (affiché dans les événements). */
  nomStocke?: string;
}

/**
 * Refus technique AVANT toute exécution : `A_CONFIRMER` puis `ECHOUE` (transition documentée), jamais `EN_COURS`. Aucun coût
 * estimé n'est enregistré (une confirmation tardive d'une ligne restée `A_CONFIRMER` ne pourrait donc rien dépenser).
 */
async function refusTechnique(c: ContexteAppel, appel: AppelOutilModele, rang: number, r: Refus): Promise<void> {
  const ligne = await store.enregistrerAppelOutil(
    {
      messageId: c.messageId,
      callId: appel.id,
      rank: rang,
      toolName: r.nomStocke ?? r.nom,
      kind: r.kind,
      entrees: r.entrees,
      resume: r.resume,
      ...(r.direct ? { refus: { code: r.code, message: r.message, resultat: r.texte } } : { statutInitial: "A_CONFIRMER" as const, coutEstimeUsd: null }),
      siteId: r.siteId,
    },
    c.d.store,
  );
  if (ligne.status === "A_CONFIRMER") await clorePuisRefuser(c, ligne.id, r);
  c.sortie.envoyer({ type: "tool_start", id: ligne.id, callId: appel.id, name: r.nom, label: r.libelle, kind: r.kind });
  c.sortie.envoyer({ type: "tool_end", id: ligne.id, ok: false, summary: r.message, errorCode: r.code });
}

// ── Exécution d'une décision ──────────────────────────────────

/** Flux d'une décision (confirmation ou refus) puis, si plus rien n'attend, reprise de la réponse. NE LÈVE JAMAIS. */
export async function executerDecision(prepare: DecisionPreparee, emettre: EmetteurEvenements, options: OptionsExecution = {}, deps: DepsMoteur = {}): Promise<void> {
  const sortie = new Sortie(emettre);
  try {
    const d = await Dependances.depuis(deps);
    const appel = prepare.appel;
    if (prepare.decision === "CONFIRMER") {
      if (!(await executerAppelConfirme(d, appel, sortie))) return;
    } else {
      sortie.envoyer({ type: "tool_start", id: appel.id, callId: appel.callId, name: nomSur(appel.toolName), label: await libelleDe(d, appel.toolName), kind: appel.kind });
      sortie.envoyer({ type: "tool_end", id: appel.id, ok: false, summary: MESSAGES_MOTEUR.ACTION_REFUSEE, errorCode: "REFUSE_PAR_UTILISATEUR" });
    }
    await reprendre(d, appel, sortie, options.signal);
  } catch (erreur) {
    if (!estErreurAttendue(erreur)) journaliser("décision", erreur);
    sortie.erreur(erreurFluxDepuis(erreur));
  } finally {
    if (!sortie.termine) sortie.erreur({ error: MESSAGE_ERREUR_INTERNE, status: 500, code: "ERREUR_INTERNE" });
  }
}

/** Libellé lu dans le registre COMPLET (indépendant des groupes chargés). */
async function libelleDe(d: Dependances, nom: string): Promise<string> {
  try {
    return (await d.registre()).trouver(nom)?.libelle ?? nomSur(nom);
  } catch {
    return nomSur(nom);
  }
}

/**
 * Exécution d'un appel CONFIRMÉ par cette requête : `CONFIRME -> EN_COURS` (garde de statut : une seule exécution), entrées
 * ENREGISTRÉES revalidées, plafond confirmé, sans signal (l'action va au bout même si le navigateur se déconnecte). Faux si rien
 * n'a été exécuté et qu'un événement `error` est parti.
 *
 * INVARIANT (lot 7) : l'outil est cherché dans le registre COMPLET (`registre.trouver`), JAMAIS filtré par les groupes chargés :
 * l'appel a été accepté quand son groupe était chargé, la décision de l'utilisateur fait foi. Aucun appel à `groupeDe` / `pourApi`
 * ici (prouvé par `moteur-groupes.integration.test.ts`).
 */
async function executerAppelConfirme(d: Dependances, appel: ChatToolCall, sortie: Sortie): Promise<boolean> {
  const demarre = await store.demarrerAppelOutil(appel.id, d.store);
  if (!demarre) {
    sortie.erreur({ error: MESSAGES_MOTEUR.APPEL_DEJA_TRAITE, status: 409, code: "APPEL_DEJA_TRAITE" });
    return false;
  }
  let clos = false;
  try {
    const registre = await d.registre();
    const outil = registre.trouver(demarre.toolName);
    const nom = nomSur(demarre.toolName);
    sortie.envoyer({ type: "tool_start", id: demarre.id, callId: demarre.callId, name: nom, label: outil?.libelle ?? nom, kind: demarre.kind });
    if (!outil) {
      const texte = refusPourModele(nom, "OUTIL_INCONNU", MESSAGES_OUTILS.OUTIL_INCONNU);
      await store.cloreAppelOutil(demarre.id, { statut: "ECHOUE", resultat: texte, errorCode: "OUTIL_INCONNU", errorMessage: MESSAGES_OUTILS.OUTIL_INCONNU }, d.store);
      clos = true;
      sortie.envoyer({ type: "tool_end", id: demarre.id, ok: false, summary: MESSAGES_OUTILS.OUTIL_INCONNU, errorCode: "OUTIL_INCONNU" });
      return true;
    }
    const conversation = await store.lireConversation(demarre.conversationId, d.store);
    if (!conversation) {
      sortie.erreur({ error: MESSAGES_MOTEUR.CONVERSATION_INTROUVABLE, status: 404, code: "CONVERSATION_INTROUVABLE" });
      return false;
    }
    const res = await lancerOutil(
      outil,
      demarre.inputs,
      {
        prisma: d.prisma,
        maintenant: d.maintenant,
        conversationId: conversation.id,
        acteur: CHAT_ACTEUR,
        siteId: conversation.siteId,
        plafondConfirmeUsd: demarre.confirmedCostCapUsd ?? demarre.estimatedCostUsd,
        confirme: true,
        signal: undefined,
      },
      { tag: d.tag() },
    );
    // Sans `resume` : le résumé d'un appel confirmé (ce que l'utilisateur a accepté) n'est jamais écrasé.
    await store.cloreAppelOutil(
      demarre.id,
      res.ok
        ? { statut: "REUSSI", resultat: res.texteModele, errorCode: null, errorMessage: null, coutReelUsd: res.coutReelUsd }
        : { statut: "ECHOUE", resultat: res.texteModele, errorCode: res.code, errorMessage: res.message, coutReelUsd: res.coutReelUsd },
      d.store,
    );
    clos = true;
    sortie.envoyer({ type: "tool_end", id: demarre.id, ok: res.ok, summary: res.ok ? res.resume : res.message, errorCode: res.ok ? null : res.code });
    return true;
  } finally {
    if (!clos) await fermerAppelEnEchec(d, demarre.id);
  }
}

/**
 * Reprise après une décision : seulement quand plus aucun appel du message d'origine n'attend, une seule fois (verrou mémoire +
 * garde en base : un message assistant postérieur à la dernière décision prouve que la reprise a déjà eu lieu).
 */
async function reprendre(d: Dependances, appel: ChatToolCall, sortie: Sortie, signal: AbortSignal | undefined): Promise<void> {
  const { messageId, conversationId } = appel;
  const sansReprise = (attente: boolean): void =>
    sortie.envoyer({ type: "done", messageId, status: "TERMINE", costUsd: 0, inputTokens: 0, outputTokens: 0, title: null, awaitingConfirmation: attente });

  if ((await store.listerAppelsOutil(messageId, d.store)).some((a) => STATUTS_APPEL_NON_RESOLUS.includes(a.status))) return sansReprise(true);

  let verrou = prendreVerrou(conversationId);
  if (!verrou) {
    // Le flux qui écrit ENCORE le message d'origine (annonce de la confirmation) va finir : on l'attend, puis on reprend.
    // Un autre flux (nouveau message, autre reprise) livrera la suite : pas de reprise ici.
    const actuel = verrous.get(conversationId);
    if (actuel && actuel.messageId === messageId) {
      await attendre(actuel.libere, ATTENTE_VERROU_REPRISE_MS);
      verrou = prendreVerrou(conversationId);
    }
    if (!verrou) return sansReprise(false);
  }
  try {
    // Relu SOUS le verrou : un appel a pu être ajouté au message pendant l'attente.
    const appels = await store.listerAppelsOutil(messageId, d.store);
    if (appels.some((a) => STATUTS_APPEL_NON_RESOLUS.includes(a.status))) return sansReprise(true);
    if (await reponseEnCoursEnBase(d, conversationId)) return sansReprise(false);
    const origine = await d.prisma.seoChatMessage.findUnique({ where: { id: messageId }, select: { createdAt: true } });
    if (!origine) return sansReprise(false);
    const finMax = appels.reduce<number>((max, a) => Math.max(max, a.finishedAt?.getTime() ?? 0), 0);
    const dejaRepris = await d.prisma.seoChatMessage.findFirst({
      where: {
        conversationId,
        role: "ASSISTANT",
        id: { not: messageId },
        createdAt: { gt: origine.createdAt, ...(finMax > 0 ? { gte: new Date(finMax) } : {}) },
      },
      select: { id: true },
    });
    if (dejaRepris) return sansReprise(false);

    const conversation = await store.lireConversation(conversationId, d.store);
    if (!conversation) {
      sortie.erreur({ error: MESSAGES_MOTEUR.CONVERSATION_INTROUVABLE, status: 404, code: "CONVERSATION_INTROUVABLE" });
      return;
    }
    if (!(await d.ia()).etat().configure) {
      sortie.erreur({ error: MESSAGES_MOTEUR.IA_NON_CONFIGUREE, status: 503, code: "IA_NON_CONFIGUREE" });
      return;
    }
    const modele = d.modele();
    const v = verrou;
    await repondre({
      d,
      sortie,
      signal,
      conversation,
      modele,
      messageId: null,
      titre: null,
      ouvrir: async () => {
        const m = await store.ouvrirMessageAssistant(conversationId, { model: modele }, d.store);
        v.messageId = m.id;
        sortie.envoyer({ type: "message_start", messageId: m.id, conversationId, userMessageId: null });
        return m.id;
      },
    });
  } finally {
    libererVerrou(conversationId, verrou);
  }
}
