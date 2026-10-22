"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { isCostChangedError } from "./api-errors";
import type { KeywordQuote } from "./api-types";

/** Étapes d'une recherche payante : devis, confirmation, exécution. */
export type QuotedRunState<R> =
  | { phase: "idle" }
  | { phase: "quoting" }
  | { phase: "confirm"; quote: KeywordQuote; force: boolean; notice?: string }
  | { phase: "running"; force: boolean }
  | { phase: "done"; result: R }
  | { phase: "error"; error: unknown };

export type QuotedRunAction<R> =
  | { type: "ask" }
  | { type: "quoted"; quote: KeywordQuote; force: boolean }
  /** Le coût a changé pendant la confirmation : nouveau devis à confirmer, avec une explication. */
  | { type: "requoted"; quote: KeywordQuote; force: boolean; notice: string }
  | { type: "started"; force: boolean }
  | { type: "succeeded"; result: R }
  | { type: "failed"; error: unknown }
  | { type: "cancel" }
  | { type: "reset" };

/**
 * Réducteur pur. Une action qui ne correspond pas à l'étape en cours (réponse tardive, double clic) est ignorée :
 * l'état renvoyé est alors le même objet.
 */
export function quotedRunReducer<R>(state: QuotedRunState<R>, action: QuotedRunAction<R>): QuotedRunState<R> {
  switch (action.type) {
    case "ask":
      return { phase: "quoting" };
    case "quoted":
      return state.phase === "quoting" ? { phase: "confirm", quote: action.quote, force: action.force } : state;
    case "requoted":
      return state.phase === "running" ? { phase: "confirm", quote: action.quote, force: action.force, notice: action.notice } : state;
    case "started":
      return state.phase === "quoting" || state.phase === "confirm" ? { phase: "running", force: action.force } : state;
    case "succeeded":
      return state.phase === "running" ? { phase: "done", result: action.result } : state;
    case "failed":
      return state.phase === "quoting" || state.phase === "running" ? { phase: "error", error: action.error } : state;
    case "cancel":
      return state.phase === "quoting" || state.phase === "confirm" || state.phase === "running" ? { phase: "idle" } : state;
    case "reset":
      return state.phase === "idle" ? state : { phase: "idle" };
  }
}

/** Vrai si la recherche ne coûte rien : copie en mémoire non forcée, ou coût estimé nul. */
export function isFreeQuote(quote: KeywordQuote, force: boolean): boolean {
  return (quote.fromCache && !force) || quote.estimate.usd <= 0;
}

export interface QuotedFlowDeps<P, R> {
  quote: (params: P, force: boolean) => Promise<KeywordQuote>;
  run: (params: P, force: boolean) => Promise<R>;
  autoRunWhenFree: boolean;
  dispatch: (action: QuotedRunAction<R>) => void;
  /** Faux dès qu'une demande plus récente, une annulation ou une remise à zéro a eu lieu. */
  isCurrent: () => boolean;
}

/** Exécute la recherche (étape « confirmée ») ; un résultat ou une erreur tardifs sont ignorés. */
export async function executeQuotedRun<P, R>(deps: QuotedFlowDeps<P, R>, params: P, force: boolean): Promise<void> {
  deps.dispatch({ type: "started", force });
  try {
    const result = await deps.run(params, force);
    if (deps.isCurrent()) deps.dispatch({ type: "succeeded", result });
  } catch (error) {
    if (!deps.isCurrent()) return;
    // Coût changé entre le devis et la confirmation : on présente le nouveau devis au lieu d'une erreur.
    if (isCostChangedError(error) && error.quote) deps.dispatch({ type: "requoted", quote: error.quote, force, notice: error.message });
    else deps.dispatch({ type: "failed", error });
  }
}

/** Demande un devis, puis lance directement la recherche si elle est gratuite (et que le mode automatique est actif). */
export async function askQuotedRun<P, R>(deps: QuotedFlowDeps<P, R>, params: P, force: boolean): Promise<void> {
  deps.dispatch({ type: "ask" });
  let quote: KeywordQuote;
  try {
    quote = await deps.quote(params, force);
  } catch (error) {
    if (deps.isCurrent()) deps.dispatch({ type: "failed", error });
    return;
  }
  if (!deps.isCurrent()) return;
  if (deps.autoRunWhenFree && isFreeQuote(quote, force)) {
    await executeQuotedRun(deps, params, force);
    return;
  }
  deps.dispatch({ type: "quoted", quote, force });
}

/**
 * Devis puis exécution d'une recherche payante. `ask` demande le devis ; `confirm` lance la recherche une fois le devis
 * présenté ; `cancel` et `reset` abandonnent (une réponse tardive est alors ignorée).
 */
export function useQuotedRun<P, R>(options: {
  quote: (params: P, force: boolean) => Promise<KeywordQuote>;
  run: (params: P, force: boolean) => Promise<R>;
  autoRunWhenFree?: boolean;
}) {
  const [state, dispatch] = useReducer(quotedRunReducer<R>, { phase: "idle" } as QuotedRunState<R>);
  const [params, setParams] = useState<P | null>(null);
  const generation = useRef(0);
  const latest = useRef({ options, state, params });

  useEffect(() => {
    latest.current = { options, state, params };
  });
  // Au démontage, toute réponse en attente devient tardive.
  useEffect(() => {
    return () => {
      generation.current += 1;
    };
  }, []);

  const makeDeps = useCallback((id: number): QuotedFlowDeps<P, R> => {
    const current = latest.current.options;
    return {
      quote: current.quote,
      run: current.run,
      autoRunWhenFree: current.autoRunWhenFree ?? true,
      dispatch,
      isCurrent: () => generation.current === id,
    };
  }, []);

  const ask = useCallback(
    (next: P, opts?: { force?: boolean }) => {
      generation.current += 1;
      setParams(next);
      void askQuotedRun(makeDeps(generation.current), next, opts?.force ?? false);
    },
    [makeDeps],
  );

  const confirm = useCallback(() => {
    const { state: s, params: p } = latest.current;
    if (s.phase !== "confirm" || p === null) return;
    void executeQuotedRun(makeDeps(generation.current), p, s.force);
  }, [makeDeps]);

  const cancel = useCallback(() => {
    generation.current += 1;
    dispatch({ type: "cancel" });
  }, []);

  const reset = useCallback(() => {
    generation.current += 1;
    setParams(null);
    dispatch({ type: "reset" });
  }, []);

  return { state, params, ask, confirm, cancel, reset };
}
