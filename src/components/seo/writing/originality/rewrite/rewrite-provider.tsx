"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, type ReactNode } from "react";
import type { CopiedPassage, OriginalityRun } from "@/lib/seo/originality/types";
import type { RewriteApi, RewriteApplyHandler } from "./rewrite-api";
import { initialRewriteFlow, rewriteFlowReducer, type RewriteFlowState } from "./rewrite-flow";
import { candidateIndexes, classifyRewriteError, decideAccept, maxCostForRewrite } from "./rewrite-logic";

export interface RewriteContextValue {
  state: RewriteFlowState;
  run: OriginalityRun;
  /** Identifiant du site, pour le lien vers les Paramètres (facultatif). */
  siteId: string | null;
  applyDisabled: boolean;
  /** Raison qui empêche de DEMANDER une réécriture maintenant, ou null. */
  startBlockedReason: string | null;
  ask: (which: "all" | CopiedPassage) => void;
  confirm: () => void;
  cancel: () => void;
  close: () => void;
  accept: (passageIndex: number) => void;
  reject: (passageIndex: number) => void;
}

const RewriteContext = createContext<RewriteContextValue | null>(null);

/** Contexte de la réécriture, ou null hors fournisseur / sans API : les composants ne doivent alors rien afficher. */
export function useRewrite(): RewriteContextValue | null {
  return useContext(RewriteContext);
}

export interface RewriteProviderProps {
  api: Partial<RewriteApi> | undefined;
  documentId: string;
  run: OriginalityRun | null;
  /** Relevé périmé (texte modifié depuis l'analyse). N'interrompt pas une révision déjà ouverte. */
  stale: boolean;
  /** Texte brut courant de l'éditeur. */
  getLiveText: () => string;
  /** Raison qui empêche de demander une réécriture (modifications non enregistrées…), ou null. */
  requestBlockedReason: string | null;
  /** Vrai quand l'éditeur ne peut pas être modifié (génération en cours…). */
  applyDisabled: boolean;
  onApply: RewriteApplyHandler;
  /** Identifiant du site (lien vers Paramètres › IA) ; facultatif. */
  siteId?: string;
  /** Étape de départ (réservé aux tests de rendu serveur) ; par défaut « idle ». */
  initialState?: RewriteFlowState;
  children?: ReactNode;
}

export const STALE_REASON = "Le relevé est périmé : relancez l'analyse.";
export const BUSY_REASON = "Une réécriture est déjà en cours.";

/** Fournisseur : sans les deux méthodes d'API ou sans relevé, il ne rend que ses enfants (fonctionnalité absente). */
export function RewriteProvider(props: RewriteProviderProps) {
  const { api, run, children } = props;
  if (!api?.quoteRewrite || !api.runRewrite || !run) {
    return <RewriteContext.Provider value={null}>{children}</RewriteContext.Provider>;
  }
  // `key` : tout nouveau relevé remet le déroulement à zéro.
  return <RewriteProviderInner key={run.id} {...props} api={api as RewriteApi} run={run} />;
}

function RewriteProviderInner({
  api,
  documentId,
  run,
  stale,
  getLiveText,
  requestBlockedReason,
  applyDisabled,
  onApply,
  siteId,
  initialState,
  children,
}: Omit<RewriteProviderProps, "api" | "run"> & { api: RewriteApi; run: OriginalityRun }) {
  const [state, dispatch] = useReducer(rewriteFlowReducer, initialState ?? initialRewriteFlow);
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  });
  const alive = useRef(true);
  const seq = useRef(0);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const fetchQuote = useCallback(
    (indexes: number[]) => {
      const token = ++seq.current;
      api
        .quoteRewrite(documentId, { runId: run.id, passageIndexes: indexes })
        .then((quote) => {
          if (alive.current && seq.current === token) dispatch({ type: "quoted", quote });
        })
        .catch((error: unknown) => {
          if (alive.current && seq.current === token) dispatch({ type: "failed", error: classifyRewriteError(error, "quote") });
        });
    },
    [api, documentId, run.id],
  );

  const busy = state.phase !== "idle" && state.phase !== "error";
  const startBlockedReason = stale ? STALE_REASON : requestBlockedReason ? requestBlockedReason : busy ? BUSY_REASON : null;

  const ask = useCallback(
    (which: "all" | CopiedPassage) => {
      const current = stateRef.current;
      if ((current.phase !== "idle" && current.phase !== "error") || stale || requestBlockedReason) return;
      const indexes = candidateIndexes(run.report, which);
      if (indexes.length === 0) return;
      dispatch({ type: "ask", indexes });
      fetchQuote(indexes);
    },
    [fetchQuote, requestBlockedReason, run.report, stale],
  );

  const confirm = useCallback(() => {
    const current = stateRef.current;
    if (current.phase !== "confirm") return;
    const { indexes, quote } = current;
    dispatch({ type: "confirm" });
    const token = ++seq.current;
    api
      .runRewrite(documentId, { runId: run.id, passageIndexes: indexes, maxCostUsd: maxCostForRewrite(quote) })
      .then((result) => {
        if (alive.current && seq.current === token) dispatch({ type: "done", result, requestedCount: indexes.length });
      })
      .catch((error: unknown) => {
        if (!alive.current || seq.current !== token) return;
        const info = classifyRewriteError(error, "run");
        if (info.kind === "cost_changed") {
          dispatch({ type: "conflict", message: info.message });
          fetchQuote(indexes);
        } else {
          dispatch({ type: "failed", error: info });
        }
      });
  }, [api, documentId, fetchQuote, run.id]);

  const cancel = useCallback(() => {
    seq.current += 1; // une réponse tardive du devis est ignorée
    dispatch({ type: "cancel" });
  }, []);

  const close = useCallback(() => dispatch({ type: "close" }), []);

  const accept = useCallback(
    (passageIndex: number) => {
      const current = stateRef.current;
      if (current.phase !== "review") return;
      const decision = decideAccept(current.items, passageIndex, { getLiveText, onApply });
      if (decision) dispatch(decision);
    },
    [getLiveText, onApply],
  );

  const reject = useCallback((passageIndex: number) => dispatch({ type: "reject", passageIndex }), []);

  const value = useMemo<RewriteContextValue>(
    () => ({ state, run, siteId: siteId ?? null, applyDisabled, startBlockedReason, ask, confirm, cancel, close, accept, reject }),
    [state, run, siteId, applyDisabled, startBlockedReason, ask, confirm, cancel, close, accept, reject],
  );

  return <RewriteContext.Provider value={value}>{children}</RewriteContext.Provider>;
}
