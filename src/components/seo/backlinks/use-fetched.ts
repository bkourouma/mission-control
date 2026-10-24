"use client";

/**
 * Hooks de lecture des tableaux Backlinks.
 *  - `useFetched` : GET d'une adresse ; une réponse périmée (adresse changée entre-temps) est ignorée ;
 *  - `useDebounced` : valeur retardée (recherche).
 */
import { useCallback, useEffect, useState } from "react";
import { apiErrorMessage, fetchJson } from "./table-logic";

interface State<T> {
  key: string | null;
  attempt: number;
  data: T | null;
  error: string | null;
}

export interface UseFetchedResult<T> {
  /** Données de l'adresse courante (null tant qu'elles ne sont pas arrivées ou en cas d'erreur). */
  data: T | null;
  loading: boolean;
  error: string | null;
  retry: () => void;
  /** Remplace les données de l'adresse courante (résultat d'un POST). */
  replace: (data: T) => void;
}

export function useFetched<T>(url: string | null): UseFetchedResult<T> {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<State<T>>({ key: null, attempt: 0, data: null, error: null });

  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    let live = true;
    fetchJson<T>(url, { signal: controller.signal })
      .then((data) => {
        if (live) setState({ key: url, attempt, data, error: null });
      })
      .catch((err: unknown) => {
        if (live && !controller.signal.aborted) setState({ key: url, attempt, data: null, error: apiErrorMessage(err) });
      });
    return () => {
      live = false;
      controller.abort();
    };
  }, [url, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const replace = useCallback((data: T) => setState({ key: url, attempt, data, error: null }), [url, attempt]);

  const current = url !== null && state.key === url && state.attempt === attempt;
  return {
    data: current ? state.data : null,
    loading: url !== null && !current,
    error: current ? state.error : null,
    retry,
    replace,
  };
}

export function useDebounced<T>(value: T, delayMs = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}
