"use client";

/**
 * Hook de l'écran « Discussion » : porte tout l'état (conversation choisie dans l'adresse, requêtes, fil, flux en cours) et
 * expose des actions simples à l'écran. La lecture des flux est dans `chat-controleur.ts` (testé sans React) ; ici on ne fait
 * que brancher le réducteur, les requêtes et le routeur.
 *
 * Décisions :
 * - « Renvoyer » : le message utilisateur resté local (jamais accepté par le serveur) est retiré par `retirer_envoi`, puis le
 *   texte est renvoyé : le fil ne montre pas deux fois le même message.
 * - Le détail d'une conversation n'est chargé qu'une fois par sélection (`staleTime` infini, pas de rechargement au retour
 *   de focus) : pendant et après un flux, l'état local fait foi. Il est rechargé explicitement après tout échec, arrêt ou
 *   coupure d'une confirmation ou d'un refus, puis l'erreur éventuelle est réaffichée.
 * - Nouvelle conversation : l'état local pointe vers elle avant que l'adresse ne suive (page dynamique). Tant que l'adresse n'a
 *   pas rattrapé (`attente`, voir `selection-logic.ts`), le flux n'est ni annulé ni l'état remis à zéro.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useReducer, useRef, useState } from "react";
import { toast } from "sonner";
import { ApiError } from "@/lib/api-client";
import { useCentreSites } from "../centre/centre-sites";
import {
  createChatConversation,
  deleteChatConversation,
  fetchChatConversation,
  fetchChatConversations,
  fetchChatEtat,
  patchChatConversation,
  saveChatPlafond,
} from "./chat-api";
import { creerVerrou, sousVerrou } from "../verrou";
import { archiverSousVerrou } from "./archivage-logic";
import { envoyerUnMessage, reducerChat, traiterAppel, type ResultatFlux } from "./chat-controleur";
import { messageErreurSimple, type ContexteErreurChat, type OptionsErreurChat } from "./chat-erreurs";
import { appelsEnAttente, ETAT_INITIAL, etatPourConversation, peutRenvoyer, raisonBlocageSaisie } from "./chat-etat-logic";
import { attendreAdresse, conversationVisible, decisionChangement, ensembleAttentes, raisonIgnoree, type AttenteAdresse } from "./selection-logic";
import type { ChatConversationDto, ChatConversationReponse, ChatEtatDto, ChatFilState } from "./chat-types";
import { hrefConversation } from "./conversations-logic";
import { blocageSaisie } from "./saisie-logic";
import type { PieceJointeApi } from "./pieces-jointes-logic";

// ── Clés de requêtes ──────────────────────────────────────────

export const CHAT_ETAT_KEY = ["seo", "superviseur", "chat", "etat"] as const;
/** Préfixe commun des listes (actives et archivées) : sert aux invalidations. */
export const CHAT_CONVERSATIONS_KEY = ["seo", "superviseur", "chat", "conversations"] as const;
export const chatConversationsKey = (archivees: boolean) => [...CHAT_CONVERSATIONS_KEY, archivees ? "archivees" : "actives"] as const;
export const chatConversationKey = (id: string) => ["seo", "superviseur", "chat", "conversation", id] as const;

/** Rafraîchissement de l'heure de référence (expiration des confirmations). */
export const MAINTENANT_MS = 30_000;

/** Identifiant factice passé à `blocageSaisie` quand aucune conversation n'est choisie : la saisie crée la conversation. */
const CONVERSATION_A_CREER = "nouvelle-discussion";

// ── Fonctions pures ───────────────────────────────────────────

/** Adresse sans le paramètre `c` (aucune conversation choisie). */
export function hrefSansConversation(pathname: string, params: string | URLSearchParams): string {
  const next = new URLSearchParams(params);
  next.delete("c");
  const qs = next.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

/** Adresse de la conversation `id` à partir de l'adresse courante. */
export function hrefVersConversation(pathname: string, id: string, params: string | URLSearchParams): string {
  return `${pathname}${hrefConversation(id, params)}`;
}

/** Identifiant de conversation de l'adresse (`?c=`), nul si absent ou vide. */
export function conversationDepuisParams(params: { get(nom: string): string | null }): string | null {
  const c = params.get("c");
  return c && c.trim() !== "" ? c : null;
}

/** Erreur d'une action, avec un message lisible (rejet pour les boîtes de dialogue). */
function erreurLisible(err: unknown, contexte: ContexteErreurChat): Error {
  return new Error(messageErreurSimple(err, contexte));
}

function statutHttp(err: unknown): number | null {
  return err instanceof ApiError ? err.status : null;
}

// ── Hook ──────────────────────────────────────────────────────

export function useChatDiscussion() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const sitesQuery = useCentreSites();

  const conversationId = conversationDepuisParams(searchParams);
  const [archivees, setArchivees] = useState(false);
  const [state, dispatch] = useReducer(reducerChat, ETAT_INITIAL);
  const [maintenant, setMaintenant] = useState(() => new Date());
  // Nouvelle conversation créée par `envoyer` dont l'adresse n'a pas encore suivi.
  const [attente, setAttente] = useState<AttenteAdresse | null>(null);

  // Références : abandon du flux en cours, gardes contre le double envoi, conversation affichée.
  const abortRef = useRef<AbortController | null>(null);
  const fluxEnCours = useRef(false);
  const verrouAppels = useRef(new Set<string>());
  const [verrouArchivage] = useState(creerVerrou);
  // Ici et non dans les boîtes : fermer une boîte pendant l'envoi puis la rouvrir ne renvoie pas la même demande.
  const [verrouBoites] = useState(creerVerrou);
  const conversationRef = useRef<string | null>(conversationId);
  const chargeePour = useRef<string | null>(null);

  // ── Requêtes ────────────────────────────────────────────────
  const etatQuery = useQuery({ queryKey: CHAT_ETAT_KEY, queryFn: fetchChatEtat, retry: false });
  const conversationsQuery = useQuery({
    queryKey: chatConversationsKey(archivees),
    queryFn: () => fetchChatConversations({ archivees }),
    retry: false,
  });
  const detailQuery = useQuery({
    queryKey: chatConversationKey(conversationId ?? ""),
    queryFn: () => fetchChatConversation(conversationId as string),
    enabled: conversationId !== null,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    staleTime: Infinity,
    gcTime: 0,
  });

  const etat = etatQuery.data;
  const modele = etat?.modele ?? null;
  const optsErreur: OptionsErreurChat = etat ? { plafondUsd: etat.plafondUsd, depenseMoisUsd: etat.depenseMoisUsd } : {};

  // L'attente est effacée dès que l'adresse a rattrapé ou que l'utilisateur est parti ailleurs (ajustement d'état au rendu).
  const decisionAttente = decisionChangement({ conversationIdEtat: state.conversationId, conversationIdAdresse: conversationId, attente }).attente;
  if (decisionAttente !== attente) setAttente(decisionAttente);

  // Conversation présentée : celle de l'adresse, ou la nouvelle conversation tant que l'adresse n'a pas rattrapé.
  const idVisible = conversationVisible({ conversationIdEtat: state.conversationId, conversationIdAdresse: conversationId, attente });
  const enAttenteAdresse = idVisible !== conversationId;
  const etatAffiche: ChatFilState = state.conversationId === idVisible ? state : etatPourConversation(idVisible);

  // ── Synchronisations ────────────────────────────────────────
  // L'heure de référence se rafraîchit toute seule.
  useEffect(() => {
    const id = setInterval(() => setMaintenant(new Date()), MAINTENANT_MS);
    return () => clearInterval(id);
  }, []);

  // Le flux en cours est abandonné au démontage.
  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );

  // Changement de conversation (clic, adresse, retour arrière) : abandon du flux puis remise à zéro, sauf pour une
  // conversation que `envoyer` vient de créer et dont l'adresse n'a pas encore suivi (décision dans `selection-logic.ts`).
  useEffect(() => {
    const decision = decisionChangement({ conversationIdEtat: state.conversationId, conversationIdAdresse: conversationId, attente });
    if (decision.action === "reinitialiser") {
      abortRef.current?.abort();
      dispatch({ type: "reinitialiser", conversationId });
    }
    if (decision.action === "reinitialiser" || decision.attente === null) conversationRef.current = conversationId;
  }, [conversationId, state.conversationId, attente]);

  // Le détail chargé alimente le fil, une seule fois par sélection et seulement au repos.
  const detail = detailQuery.data;
  useEffect(() => {
    if (!conversationId || !detail) return;
    if (chargeePour.current === conversationId) return;
    if (state.conversationId !== conversationId || state.phase !== "repos") return;
    chargeePour.current = conversationId;
    dispatch({ type: "charger", conversationId, messages: detail.messages });
  }, [conversationId, detail, state.conversationId, state.phase]);

  // ── Navigation ──────────────────────────────────────────────
  // Pas de `useCallback` : le compilateur React mémorise lui-même ces fonctions.
  const selectionner = (id: string) => {
    setAttente(null); // l'utilisateur choisit lui-même : toute attente de nouvelle conversation est périmée
    router.replace(hrefVersConversation(pathname, id, searchParams.toString()), { scroll: false });
  };

  const deselectionner = () => {
    setAttente(null);
    router.replace(hrefSansConversation(pathname, searchParams.toString()), { scroll: false });
  };

  // ── Aides de mise à jour des requêtes ───────────────────────
  const invaliderListeEtBudget = () => {
    void queryClient.invalidateQueries({ queryKey: CHAT_CONVERSATIONS_KEY });
    void queryClient.invalidateQueries({ queryKey: CHAT_ETAT_KEY });
  };

  const appliquerTitre = (id: string, titre: string) => {
    queryClient.setQueriesData<ChatConversationDto[]>({ queryKey: CHAT_CONVERSATIONS_KEY }, (liste) =>
      liste ? liste.map((c) => (c.id === id ? { ...c, title: titre } : c)) : liste,
    );
    queryClient.setQueryData<ChatConversationReponse>(chatConversationKey(id), (d) =>
      d ? { ...d, conversation: { ...d.conversation, title: titre } } : d,
    );
  };

  /** L'état du serveur fait foi : recharge la conversation, puis remet l'erreur à l'écran. */
  const recharger = async (id: string, erreur: ResultatFlux["erreur"]) => {
    try {
      const data = await queryClient.fetchQuery({ queryKey: chatConversationKey(id), queryFn: () => fetchChatConversation(id), staleTime: 0 });
      if (conversationRef.current !== id) return;
      chargeePour.current = id;
      dispatch({ type: "charger", conversationId: id, messages: data.messages });
      if (erreur) dispatch({ type: "echec", erreur });
    } catch {
      // Conversation disparue : l'erreur est déjà affichée, et l'écran montrera « introuvable ».
    }
  };

  /**
   * Suites communes à toute fin de flux : titre, liste, budget. Après un flux de confirmation / refus (`suite`) qui n'a pas
   * abouti (échec, arrêt, coupure, événement `error`), l'état du serveur fait foi : rechargement puis erreur réaffichée.
   */
  const apresFlux = async (id: string, res: ResultatFlux, suite: boolean) => {
    if (res.titre) appliquerTitre(id, res.titre);
    invaliderListeEtBudget();
    if (suite && (res.erreur !== null || !res.termine)) await recharger(id, res.erreur);
  };

  // ── Envoi, arrêt, confirmations ─────────────────────────────
  const lancerFlux = async (id: string, scenario: (signal: AbortSignal) => Promise<ResultatFlux>, suite: boolean) => {
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    fluxEnCours.current = true;
    try {
      const res = await scenario(ctrl.signal);
      await apresFlux(id, res, suite);
    } finally {
      if (abortRef.current === ctrl) abortRef.current = null;
      fluxEnCours.current = false;
    }
  };

  const envoyerTexte = async (id: string, texte: string, pieces: readonly PieceJointeApi[] = []) => {
    await lancerFlux(id, (signal) => envoyerUnMessage({ conversationId: id, texte, pieces, signal, dispatch, modele, opts: optsErreur }), false);
  };

  /** Renvoie `false` si le message n'a pas pu partir (création de la conversation refusée) : l'écran rend alors le brouillon. */
  const envoyer = async (texte: string, pieces: readonly PieceJointeApi[] = []): Promise<boolean> => {
    const contenu = texte.trim();
    if (contenu === "" || fluxEnCours.current) return false;
    fluxEnCours.current = true; // garde synchrone pendant la création de la conversation ; reprise ensuite par `lancerFlux`
    let id = idVisible;
    if (!id) {
      try {
        const creee = await createChatConversation({ siteId: null });
        id = creee.id;
        chargeePour.current = id; // le fil local fait foi : pas de chargement du détail
        conversationRef.current = id;
        // L'état local pointe vers la nouvelle conversation ; l'adresse suivra après un aller-retour serveur : on l'attend
        // pour que l'effet de changement de conversation n'annule pas ce premier envoi.
        setAttente(attendreAdresse(id, conversationId));
        dispatch({ type: "reinitialiser", conversationId: id });
        void queryClient.invalidateQueries({ queryKey: CHAT_CONVERSATIONS_KEY });
        router.replace(hrefVersConversation(pathname, id, searchParams.toString()), { scroll: false });
      } catch (err) {
        fluxEnCours.current = false;
        toast.error(messageErreurSimple(err, "creation"));
        return false;
      }
    }
    fluxEnCours.current = false;
    await envoyerTexte(id, contenu, pieces);
    return true;
  };

  const arreter = () => {
    abortRef.current?.abort();
  };

  /** Renvoie `false` sans aucun effet si la demande est ignorée (pendant un flux, déjà en traitement, sans conversation). */
  const traiter = async (action: "confirmer" | "refuser", appelId: string): Promise<boolean> => {
    const id = conversationRef.current;
    if (!id || raisonIgnoree({ conversationId: id, appelId, verrou: verrouAppels.current, fluxEnCours: fluxEnCours.current }) !== null) return false;
    await lancerFlux(
      id,
      (signal) => traiterAppel({ conversationId: id, appelId, action, signal, dispatch, modele, opts: optsErreur, verrou: verrouAppels.current }),
      true,
    );
    return true;
  };

  /** Recharge le détail depuis le serveur (bouton « Actualiser » d'un appel dont le suivi a été interrompu). Efface l'erreur. */
  const actualiser = async () => {
    const id = conversationRef.current;
    if (!id || fluxEnCours.current) return;
    await recharger(id, null);
  };

  const confirmer = (appelId: string) => void traiter("confirmer", appelId);
  const refuser = (appelId: string) => void traiter("refuser", appelId);

  const renvoyer = () => {
    const texte = etatAffiche.dernierEnvoi;
    if (!idVisible || !texte || !peutRenvoyer(etatAffiche) || fluxEnCours.current) return;
    dispatch({ type: "retirer_envoi" });
    const dernierLocal = [...etatAffiche.messages].reverse().find((m) => m.role === "UTILISATEUR");
    void envoyerTexte(idVisible, texte, dernierLocal?.local ? (dernierLocal.pieces ?? []) : []);
  };

  const effacerErreur = () => dispatch({ type: "effacer_erreur" });

  // ── Conversations ───────────────────────────────────────────
  const creation = useMutation({ mutationFn: (siteId: string | null) => createChatConversation({ siteId }) });
  const renommage = useMutation({ mutationFn: (v: { id: string; titre: string }) => patchChatConversation(v.id, { titre: v.titre }) });
  const archivage = useMutation({ mutationFn: (v: { id: string; archivee: boolean }) => patchChatConversation(v.id, { archivee: v.archivee }) });
  const suppression = useMutation({ mutationFn: (id: string) => deleteChatConversation(id) });

  const creerConversation = (siteId: string | null) =>
    sousVerrou(verrouBoites, `creer:${siteId ?? ""}`, async () => {
      const depart = conversationRef.current;
      try {
        const conversation = await creation.mutateAsync(siteId);
        void queryClient.invalidateQueries({ queryKey: CHAT_CONVERSATIONS_KEY });
        // Réponse tardive : si l'utilisateur a changé de conversation ou écrit entre-temps, on ne le déplace pas.
        if (conversationRef.current === depart && !fluxEnCours.current) selectionner(conversation.id);
        else toast.success("La conversation est créée : elle est dans la liste.");
      } catch (err) {
        throw erreurLisible(err, "creation");
      }
    });

  const renommer = (id: string, titre: string) =>
    sousVerrou(verrouBoites, `renommer:${id}`, async () => {
      try {
        const conversation = await renommage.mutateAsync({ id, titre });
        appliquerTitre(id, conversation.title);
        void queryClient.invalidateQueries({ queryKey: CHAT_CONVERSATIONS_KEY });
      } catch (err) {
        throw erreurLisible(err, "modification");
      }
    });

  const archiver = (id: string, archivee: boolean) => {
    void archiverSousVerrou(id, {
      verrou: verrouArchivage,
      envoyer: () => archivage.mutateAsync({ id, archivee }),
      surSucces: () => void queryClient.invalidateQueries({ queryKey: CHAT_CONVERSATIONS_KEY }),
      surEchec: (err) => toast.error(messageErreurSimple(err, "modification")),
      surDejaEnCours: () => toast.info(archivee ? "Archivage déjà en cours…" : "Modification déjà en cours…"),
    });
  };

  const supprimer = (id: string) =>
    sousVerrou(verrouBoites, `supprimer:${id}`, async () => {
      try {
        await suppression.mutateAsync(id);
      } catch (err) {
        // Déjà supprimée ailleurs : le résultat voulu est atteint.
        if (statutHttp(err) !== 404) throw erreurLisible(err, "suppression");
      }
      void queryClient.invalidateQueries({ queryKey: CHAT_CONVERSATIONS_KEY });
      if (conversationRef.current === id) {
        abortRef.current?.abort();
        deselectionner();
      }
    });

  const enregistrerPlafond = (plafondUsd: number | null) =>
    sousVerrou(verrouBoites, "plafond", async () => {
      const nouvelEtat: ChatEtatDto = await saveChatPlafond(plafondUsd);
      queryClient.setQueryData(CHAT_ETAT_KEY, nouvelEtat);
    });

  const basculerArchivees = () => setArchivees((v) => !v);

  // ── Valeurs dérivées (calculées au rendu) ───────────────────
  // Pastille de la liste : `awaitingConfirmation` du serveur pour toutes les conversations ; pour celle de l'état local (si son
  // fil est connu), l'état local fait foi.
  const attentes = ensembleAttentes(
    conversationsQuery.data ?? [],
    state.conversationId,
    state.messages.length > 0 ? appelsEnAttente(state).length : null,
  );
  const blocage = blocageSaisie({
    raisonFil: raisonBlocageSaisie(etatAffiche),
    conversationId: conversationId ?? CONVERSATION_A_CREER,
    etat,
  });

  return {
    conversationId: idVisible,
    enAttenteAdresse,
    state: etatAffiche,
    maintenant,
    blocage,
    attentes,
    peutRenvoyer: peutRenvoyer(etatAffiche),
    // requêtes
    etat,
    etatQuery,
    conversationsQuery,
    detailQuery,
    sites: sitesQuery.data,
    archivees,
    // actions
    envoyer,
    arreter,
    confirmer,
    refuser,
    renvoyer,
    effacerErreur,
    actualiser,
    selectionner,
    creerConversation,
    renommer,
    archiver,
    supprimer,
    enregistrerPlafond,
    basculerArchivees,
  };
}

export type ChatDiscussion = ReturnType<typeof useChatDiscussion>;
