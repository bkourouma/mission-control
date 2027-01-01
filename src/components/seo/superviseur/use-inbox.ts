"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  dismissRecommendationApi,
  fetchAttente,
  fetchPassStatus,
  fetchRecommendation,
  fetchRecommendations,
  launchPass,
  reopenRecommendationApi,
} from "./api";
import { runApply, runMarkDone } from "./inbox-actions";
import { DEFAULT_FILTERS, PAGE_SIZE, apiErrorText, conflictPassId, filtersToSearch, isActionRefusal, isConflict, isNotFound } from "./logic";
import type {
  CreateBlogTasksResponseDto,
  InboxFilters,
  PassStatusDto,
  RecommendationDetailDto,
  RecommendationDto,
  RecommendationListDto,
  SiteRefDto,
} from "./types";
import { ALREADY_SENT } from "@/components/seo/actions/action-lock";
import { creerVerrou } from "./verrou";
import type { RecommendationStatus } from "@/lib/seo/superviseur/types";
import type { AttenteDto } from "@/lib/seo/superviseur/attente";

/** Sondage léger de la liste et du dernier passage. */
export const POLL_MS = 30_000;
/** Sondage rapproché tant qu'un passage tourne, pour détecter sa fin. */
export const POLL_FAST_MS = 2_500;
/** Au-delà, on cesse d'attendre la fin d'un passage lancé à la main (le sondage normal prend le relais). */
const RELAUNCH_MAX_MS = 20 * 60_000;
/** Au-delà, une action réussie ne déplace plus le focus (la liste a pu changer pour une autre raison). */
const FOCUS_REQUEST_MS = 20_000;
/** Plafond de l'API : 200 recommandations par appel. */
const MAX_LIMIT = 200;

export interface Notice {
  tone: "ok" | "error";
  text: string;
}

export type DialogState = { type: "apply" | "dismiss"; rec: RecommendationDto; busy: boolean; error: string | null; reason: string } | null;

interface ListState {
  loaded: boolean;
  data: RecommendationListDto | null;
  ready: RecommendationDto[];
  error: string | null;
}

interface DetailState {
  data: RecommendationDetailDto | null;
  loading: boolean;
  error: string | null;
}

const EMPTY_COUNTS = null;

/** État et actions de la boîte de réception : liste filtrée, passage, détail, dialogues de confirmation, sondage. */
export function useInbox(initialFilters: InboxFilters = DEFAULT_FILTERS) {
  const [filters, setFilters] = useState<InboxFilters>(initialFilters);
  const [pageLimit, setPageLimit] = useState(PAGE_SIZE);
  const [tick, setTick] = useState(0);
  const [list, setList] = useState<ListState>({ loaded: false, data: null, ready: [], error: null });
  const [attente, setAttente] = useState<AttenteDto | null>(null);
  const [attenteError, setAttenteError] = useState<string | null>(null);
  const [passStatus, setPassStatus] = useState<PassStatusDto | null>(null);
  const [passError, setPassError] = useState<string | null>(null);
  const [relaunching, setRelaunching] = useState(false);
  const [relaunchError, setRelaunchError] = useState<string | null>(null);
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(new Set());
  const [dialog, setDialog] = useState<DialogState>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<DetailState>({ data: null, loading: false, error: null });
  const [blogDialogOpen, setBlogDialogOpen] = useState(false);

  const [listFocusNonce, setListFocusNonce] = useState(0);
  const [verrou] = useState(creerVerrou);
  /** Dialogue affiché (type et recommandation), lisible à l'arrivée d'une réponse. */
  const dialogOuvert = useRef<string | null>(null);
  const pendingFocusRef = useRef<{ id: string; at: number } | null>(null);
  const relaunchRef = useRef<{ passId: string | null; since: number } | null>(null);
  const wasRunningRef = useRef(false);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  const openBlogDialog = useCallback(() => setBlogDialogOpen(true), []);
  const closeBlogDialog = useCallback(() => setBlogDialogOpen(false), []);
  const onBlogTasksCreated = useCallback(
    (result: CreateBlogTasksResponseDto) => {
      setBlogDialogOpen(false);
      const count = result.count;
      const appliedCount = result.created.filter((c) => Boolean(c.appliedResult)).length;
      if (count === 1 && result.created[0]) {
        const first = result.created[0];
        const siteName = first.recommendation.site?.name ?? first.siteId;
        const text =
          appliedCount > 0
            ? `Tâche de blog créée et lancée pour « ${first.keyword} » (${siteName}).`
            : `Tâche de blog ajoutée à examiner pour « ${first.keyword} » (${siteName}).`;
        setNotice({ tone: "ok", text });
      } else {
        const text =
          appliedCount > 0
            ? `${count} tâches de blog créées et lancées dans le superviseur.`
            : `${count} tâches de blog ajoutées à examiner dans le superviseur.`;
        setNotice({ tone: "ok", text });
      }
      reload();
    },
    [reload]
  );

  // ── Liste ──────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const page = { limit: Math.min(MAX_LIMIT, pageLimit), offset: 0 };
        const [data, ready] = await Promise.all([
          fetchRecommendations(filters, page),
          // Section « Prêt à fusionner » : toujours visible, quel que soit le filtre d'étape (le filtre de site reste appliqué).
          fetchRecommendations({ ...DEFAULT_FILTERS, site: filters.site, stage: "ready" }, { limit: 50, offset: 0 }),
        ]);
        if (!cancelled) {
          setList({ loaded: true, data, ready: ready.items, error: null });
          // Après une action réussie, si la carte a quitté la liste, le focus passe au titre de la liste (sinon il serait perdu).
          const pending = pendingFocusRef.current;
          if (pending) {
            if (Date.now() - pending.at > FOCUS_REQUEST_MS) pendingFocusRef.current = null;
            else if (!data.items.some((it) => it.id === pending.id)) {
              pendingFocusRef.current = null;
              setListFocusNonce((n) => n + 1);
            }
          }
        }
      } catch (err) {
        if (!cancelled) setList((prev) => ({ ...prev, loaded: true, error: apiErrorText(err, "liste") }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [filters, pageLimit, tick]);

  // ── Attente des recommandations approuvées (même rythme que la liste ; un échec ne casse rien et garde la dernière valeur) ──
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await fetchAttente();
        if (!cancelled) {
          setAttente(data);
          setAttenteError(null);
        }
      } catch (err) {
        if (!cancelled) setAttenteError(apiErrorText(err, "attente"));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tick]);

  // Adresse de la page = filtres (partageable), sans recharger ni empiler l'historique.
  useEffect(() => {
    const search = filtersToSearch(filters);
    window.history.replaceState(window.history.state, "", search ? `/seo/superviseur?${search}` : "/seo/superviseur");
  }, [filters]);

  // ── Passage ────────────────────────────────────────────────
  const running = Boolean(passStatus?.running);
  const fast = running || relaunching;
  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      if (typeof document !== "undefined" && document.hidden && !fast) return;
      try {
        const status = await fetchPassStatus();
        if (cancelled) return;
        setPassStatus(status);
        setPassError(null);
        const nowRunning = Boolean(status.running);
        const attempt = relaunchRef.current;
        let finished = wasRunningRef.current && !nowRunning;
        if (attempt) {
          const over = Date.now() - attempt.since > RELAUNCH_MAX_MS;
          const done = !nowRunning && (attempt.passId ? status.last?.id === attempt.passId : true);
          if (done || over) {
            relaunchRef.current = null;
            setRelaunching(false);
            finished = true;
          }
        }
        wasRunningRef.current = nowRunning;
        if (finished) reload();
      } catch (err) {
        if (cancelled) return;
        setPassError(apiErrorText(err, "etat-passage"));
        if (relaunchRef.current && Date.now() - relaunchRef.current.since > RELAUNCH_MAX_MS) {
          relaunchRef.current = null;
          setRelaunching(false);
        }
      }
    };
    void poll();
    const id = window.setInterval(() => void poll(), fast ? POLL_FAST_MS : POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [fast, reload]);

  // Rafraîchissement automatique léger de la liste (onglet visible seulement).
  useEffect(() => {
    const id = window.setInterval(() => {
      if (!document.hidden) reload();
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [reload]);

  const relaunch = useCallback(async () => {
    if (!verrou.prendre("passage")) return;
    setRelaunchError(null);
    setRelaunching(true);
    try {
      const { passId } = await launchPass({ relaunchAudits: true });
      relaunchRef.current = { passId: passId ?? null, since: Date.now() };
    } catch (err) {
      if (isConflict(err)) {
        // Un passage tourne déjà : on attend la fin de ce passage précis (identifiant du 409).
        relaunchRef.current = { passId: conflictPassId(err), since: Date.now() };
        setNotice({ tone: "ok", text: "Un passage est déjà en cours : la liste sera mise à jour à sa fin." });
      } else {
        setRelaunching(false);
        setRelaunchError(apiErrorText(err, "passage"));
      }
    } finally {
      verrou.liberer("passage");
    }
  }, [verrou]);

  // ── Détail ─────────────────────────────────────────────────
  useEffect(() => {
    if (!selectedId) return;
    let cancelled = false;
    (async () => {
      try {
        const data = await fetchRecommendation(selectedId);
        if (!cancelled) setDetail({ data, loading: false, error: null });
      } catch (err) {
        if (!cancelled) setDetail((prev) => ({ data: prev.data?.recommendation.id === selectedId ? prev.data : null, loading: false, error: apiErrorText(err, "detail") }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedId, tick]);

  const openDetail = useCallback((id: string) => {
    setDetail({ data: null, loading: true, error: null });
    setSelectedId(id);
  }, []);
  const closeDetail = useCallback(() => setSelectedId(null), []);

  // ── Filtres ────────────────────────────────────────────────
  const changeFilters = useCallback((patch: Partial<InboxFilters>) => {
    setFilters((prev) => ({ ...prev, ...patch }));
    setPageLimit(PAGE_SIZE);
    setList((prev) => ({ ...prev, loaded: false, error: null }));
  }, []);
  const resetFilters = useCallback(() => {
    setFilters(DEFAULT_FILTERS);
    setPageLimit(PAGE_SIZE);
    setList((prev) => ({ ...prev, loaded: false, error: null }));
  }, []);
  const loadMore = useCallback(() => setPageLimit((l) => Math.min(MAX_LIMIT, l + PAGE_SIZE)), []);
  const retry = useCallback(() => {
    setList((prev) => ({ ...prev, loaded: false, error: null }));
    reload();
  }, [reload]);

  // ── Actions ────────────────────────────────────────────────
  const withBusy = useCallback(async <T,>(id: string, fn: () => Promise<T>): Promise<T> => {
    setBusyIds((prev) => new Set(prev).add(id));
    try {
      return await fn();
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  }, []);

  const requestListFocus = useCallback((id: string) => {
    pendingFocusRef.current = { id, at: Date.now() };
  }, []);

  const ouvrirDialog = useCallback((type: "apply" | "dismiss", rec: RecommendationDto) => {
    dialogOuvert.current = `${type}:${rec.id}`;
    setDialog({ type, rec, busy: false, error: null, reason: "" });
  }, []);
  const askApply = useCallback((rec: RecommendationDto) => ouvrirDialog("apply", rec), [ouvrirDialog]);
  const askDismiss = useCallback((rec: RecommendationDto) => ouvrirDialog("dismiss", rec), [ouvrirDialog]);
  const setDismissReason = useCallback((reason: string) => setDialog((d) => (d && d.type === "dismiss" && !d.busy ? { ...d, reason } : d)), []);
  /** Toujours possible, même pendant l'envoi : la demande continue et son résultat s'affiche en haut de la page. */
  const cancelDialog = useCallback(() => {
    dialogOuvert.current = null;
    setDialog(null);
  }, []);

  const confirmDialog = useCallback(async () => {
    if (!dialog || dialog.busy) return;
    const { type, rec, reason } = dialog;
    if (!verrou.prendre(rec.id)) {
      setDialog({ ...dialog, error: ALREADY_SENT });
      return;
    }
    const cle = `${type}:${rec.id}`;
    const affiche = () => dialogOuvert.current === cle;
    const echec = (texte: string) => {
      if (affiche()) setDialog({ type, rec, busy: false, error: texte, reason });
      else setNotice({ tone: "error", text: `« ${rec.title} » : ${texte}` });
    };
    setDialog({ ...dialog, busy: true, error: null });
    try {
      if (type === "apply") {
        const result = await withBusy(rec.id, () => runApply(rec));
        if (result.thrown) {
          // Refus du serveur (dont 422) : le dialogue reste ouvert avec la cause, et la liste est rechargée dans tous les cas.
          echec(result.text);
        } else {
          if (affiche()) cancelDialog();
          setNotice({ tone: result.tone, text: result.text });
          if (result.tone === "ok") requestListFocus(rec.id);
        }
        reload();
      } else {
        try {
          await withBusy(rec.id, async () => {
            await dismissRecommendationApi(rec.id, reason.trim() || undefined);
          });
          if (affiche()) cancelDialog();
          setNotice({ tone: "ok", text: `« ${rec.title} » : recommandation rejetée.` });
          requestListFocus(rec.id);
          reload();
        } catch (err) {
          echec(apiErrorText(err, "rejeter"));
          if (isConflict(err) || isNotFound(err) || isActionRefusal(err)) reload();
        }
      }
    } finally {
      verrou.liberer(rec.id);
    }
  }, [cancelDialog, dialog, reload, requestListFocus, withBusy, verrou]);

  const markDone = useCallback(
    async (rec: RecommendationDto) => {
      if (!verrou.prendre(rec.id)) return;
      try {
        const result = await withBusy(rec.id, () => runMarkDone(rec));
        setNotice({ tone: result.tone, text: result.text });
        if (result.tone === "ok") requestListFocus(rec.id);
        reload();
      } finally {
        verrou.liberer(rec.id);
      }
    },
    [reload, requestListFocus, withBusy, verrou],
  );

  const reopen = useCallback(
    async (rec: RecommendationDto) => {
      if (!verrou.prendre(rec.id)) return;
      try {
        await withBusy(rec.id, async () => {
          await reopenRecommendationApi(rec.id);
        });
        setNotice({ tone: "ok", text: `« ${rec.title} » : recommandation rouverte, elle repasse « À examiner ».` });
        requestListFocus(rec.id);
        reload();
      } catch (err) {
        setNotice({ tone: "error", text: apiErrorText(err, "rouvrir") });
        if (isConflict(err) || isNotFound(err)) reload();
      } finally {
        verrou.liberer(rec.id);
      }
    },
    [reload, requestListFocus, withBusy, verrou],
  );

  const sites: SiteRefDto[] = list.data?.sites ?? [];
  const counts: Record<RecommendationStatus, number> | null = list.data?.counts ?? EMPTY_COUNTS;
  const items = list.data?.items ?? [];
  const total = list.data?.total ?? 0;

  return {
    filters,
    changeFilters,
    resetFilters,
    items,
    total,
    counts,
    sites,
    ready: list.ready,
    loading: !list.loaded,
    listError: list.error,
    hasMore: items.length < total && pageLimit < MAX_LIMIT,
    capped: items.length < total && pageLimit >= MAX_LIMIT,
    loadMore,
    retry,
    attente,
    attenteError,
    passStatus,
    passError,
    relaunching,
    relaunchError,
    relaunch,
    busyIds,
    dialog,
    askApply,
    askDismiss,
    cancelDialog,
    confirmDialog,
    setDismissReason,
    reopen,
    markDone,
    listFocusNonce,
    notice,
    dismissNotice: () => setNotice(null),
    selectedId,
    detail,
    openDetail,
    closeDetail,
    blogDialogOpen,
    openBlogDialog,
    closeBlogDialog,
    onBlogTasksCreated,
    reload,
  };
}
