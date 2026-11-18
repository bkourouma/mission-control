"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RelevesState } from "@/lib/seo/rank-releve-types";
import { fetchReleves, releveErrorMessage } from "./releve-api";
import { isActive } from "./releve-logic";

/** Intervalle de rafraîchissement tant qu'un relevé est en cours, et au repos. */
export const FAST_POLL_MS = 8_000;
export const SLOW_POLL_MS = 60_000;

/**
 * Charge l'état des relevés puis le rafraîchit seul : toutes les 8 s tant qu'une demande ou le relevé hebdomadaire est
 * en cours, toutes les 60 s sinon. S'arrête quand l'onglet est caché (et relit aussitôt à son retour) ; nettoyé au démontage.
 */
export function useReleveState(siteId: string) {
  const [state, setState] = useState<RelevesState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const stateRef = useRef<RelevesState | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const controller = useRef<AbortController | null>(null);
  const alive = useRef(true);
  const loadRef = useRef<() => Promise<void>>(async () => {});

  const clearTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };

  useEffect(() => {
    alive.current = true;
    const hidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";

    const schedule = () => {
      clearTimer();
      if (!alive.current || hidden()) return;
      timer.current = setTimeout(() => void load(), isActive(stateRef.current) ? FAST_POLL_MS : SLOW_POLL_MS);
    };

    async function load() {
      controller.current?.abort();
      const current = new AbortController();
      controller.current = current;
      try {
        const next = await fetchReleves(siteId, current.signal);
        if (!alive.current || current.signal.aborted) return;
        stateRef.current = next;
        setState(next);
        setError(null);
      } catch (err) {
        if (!alive.current || current.signal.aborted) return;
        setError(releveErrorMessage(err));
      } finally {
        if (alive.current && !current.signal.aborted) {
          setLoading(false);
          schedule();
        }
      }
    }
    loadRef.current = load;

    const onVisibility = () => {
      if (hidden()) {
        clearTimer();
        controller.current?.abort();
      } else {
        void load();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    void load();

    return () => {
      alive.current = false;
      clearTimer();
      controller.current?.abort();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [siteId]);

  /** Relit l'état tout de suite (après un lancement, par exemple). */
  const refresh = useCallback(() => loadRef.current(), []);

  return { state, error, loading, refresh };
}
