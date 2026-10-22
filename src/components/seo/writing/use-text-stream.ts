"use client";

import { useCallback, useEffect, useReducer, useRef } from "react";
import { isAbortError } from "./service-error";

/**
 * Lecture d'un texte produit en flux (article ou réponse de l'IA).
 *
 * - `textStreamReducer` et `consumeStream` sont purs (sans React) et testés à part.
 * - Une annulation voulue (arrêt manuel, démontage) n'est jamais une erreur : la phase devient `stopped` et le texte
 *   déjà reçu est conservé.
 * - Le hook regroupe les petits fragments (environ 50 ms) pour ne pas redessiner l'écran à chaque mot ; le texte
 *   final est toujours complet.
 */

export type TextStreamPhase = "idle" | "streaming" | "done" | "stopped" | "error";

export interface TextStreamState {
  phase: TextStreamPhase;
  text: string;
  error: unknown;
}

export type TextStreamAction =
  | { type: "start" }
  | { type: "chunk"; text: string }
  | { type: "finish" }
  | { type: "stop" }
  | { type: "fail"; error: unknown }
  | { type: "reset" };

export const INITIAL_TEXT_STREAM_STATE: TextStreamState = { phase: "idle", text: "", error: null };

/** Délai de regroupement des fragments, en millisecondes. */
export const STREAM_FLUSH_MS = 50;

export function textStreamReducer(state: TextStreamState, action: TextStreamAction): TextStreamState {
  switch (action.type) {
    case "start":
      // Un deuxième lancement pendant un flux est ignoré.
      if (state.phase === "streaming") return state;
      return { phase: "streaming", text: "", error: null };
    case "chunk":
      if (state.phase !== "streaming" || !action.text) return state;
      return { ...state, text: state.text + action.text };
    case "finish":
      return state.phase === "streaming" ? { ...state, phase: "done" } : state;
    case "stop":
      return state.phase === "streaming" ? { ...state, phase: "stopped" } : state;
    case "fail":
      // Une annulation n'est jamais une erreur ; sinon le texte déjà reçu est gardé.
      if (state.phase !== "streaming") return state;
      return isAbortError(action.error) ? { ...state, phase: "stopped" } : { ...state, phase: "error", error: action.error };
    case "reset":
      return INITIAL_TEXT_STREAM_STATE;
    default:
      return state;
  }
}

/**
 * Lit tout le flux et traduit son déroulement en actions. Ne lève jamais d'exception.
 * Après `signal.aborted`, plus aucun fragment n'est transmis et la fin est un arrêt (pas une erreur).
 */
export async function consumeStream(source: AsyncIterable<string>, signal: AbortSignal, dispatch: (action: TextStreamAction) => void): Promise<void> {
  try {
    for await (const chunk of source) {
      if (signal.aborted) break;
      dispatch({ type: "chunk", text: chunk });
    }
    dispatch({ type: signal.aborted ? "stop" : "finish" });
  } catch (error) {
    if (signal.aborted || isAbortError(error)) dispatch({ type: "stop" });
    else dispatch({ type: "fail", error });
  }
}

export interface TextStreamControls {
  state: TextStreamState;
  run(): Promise<void>;
  stop(): void;
  reset(): void;
}

export function useTextStream(start: (signal: AbortSignal) => AsyncIterable<string>): TextStreamControls {
  const [state, dispatch] = useReducer(textStreamReducer, INITIAL_TEXT_STREAM_STATE);
  const startRef = useRef(start);
  const controllerRef = useRef<AbortController | null>(null);
  const runIdRef = useRef(0);
  const activeRef = useRef(false);
  const pendingRef = useRef("");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    startRef.current = start;
  });

  const flush = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (pendingRef.current) {
      const text = pendingRef.current;
      pendingRef.current = "";
      dispatch({ type: "chunk", text });
    }
  }, []);

  const discardPending = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    pendingRef.current = "";
  }, []);

  const run = useCallback(async () => {
    if (activeRef.current) return;
    activeRef.current = true;
    const id = ++runIdRef.current;
    const controller = new AbortController();
    controllerRef.current = controller;
    discardPending();
    dispatch({ type: "start" });

    const send = (action: TextStreamAction) => {
      // Les messages d'un flux ancien (arrêté, remplacé) sont ignorés.
      if (id !== runIdRef.current) return;
      if (action.type === "chunk") {
        pendingRef.current += action.text;
        if (timerRef.current === null) {
          timerRef.current = setTimeout(() => {
            timerRef.current = null;
            flush();
          }, STREAM_FLUSH_MS);
        }
        return;
      }
      flush();
      dispatch(action);
    };

    try {
      await consumeStream(startRef.current(controller.signal), controller.signal, send);
    } catch (error) {
      // `start` a pu échouer avant même de rendre un flux.
      send({ type: "fail", error });
    } finally {
      if (id === runIdRef.current) activeRef.current = false;
    }
  }, [discardPending, flush]);

  const stop = useCallback(() => {
    controllerRef.current?.abort();
    activeRef.current = false;
    flush();
    dispatch({ type: "stop" });
  }, [flush]);

  const reset = useCallback(() => {
    controllerRef.current?.abort();
    activeRef.current = false;
    runIdRef.current += 1;
    discardPending();
    dispatch({ type: "reset" });
  }, [discardPending]);

  // Démontage : annule le flux en cours et abandonne les fragments en attente.
  useEffect(
    () => () => {
      controllerRef.current?.abort();
      runIdRef.current += 1;
      discardPending();
    },
    [discardPending],
  );

  return { state, run, stop, reset };
}
