"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { fetchEvents, journalErrorText } from "./api";
import { DEFAULT_FILTERS, JOURNAL_PATH, filtersToSearch } from "./logic";
import type { JournalEventDto, JournalFilters, JournalListDto, JournalSiteDto } from "./types";

interface State {
  loaded: boolean;
  items: JournalEventDto[];
  total: number;
  nextBefore: string | null;
  monthCostUsd: number;
  sites: JournalSiteDto[];
  error: string | null;
}

const INITIAL: State = { loaded: false, items: [], total: 0, nextBefore: null, monthCostUsd: 0, sites: [], error: null };

/** État de l'écran : liste filtrée, pagination « Voir plus » par curseur, erreurs, adresse de la page = filtres. */
export function useJournal(initialFilters: JournalFilters = DEFAULT_FILTERS) {
  const [filters, setFilters] = useState<JournalFilters>(initialFilters);
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<State>(INITIAL);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  // Un changement de filtre ou un rechargement rend caduque toute réponse en vol.
  const generation = useRef(0);

  useEffect(() => {
    const mine = ++generation.current;
    (async () => {
      try {
        const data: JournalListDto = await fetchEvents(filters);
        if (generation.current !== mine) return;
        setMoreError(null);
        setState({ loaded: true, items: data.items, total: data.total, nextBefore: data.nextBefore, monthCostUsd: data.monthCostUsd, sites: data.sites, error: null });
      } catch (err) {
        if (generation.current !== mine) return;
        setState((prev) => ({ ...prev, loaded: true, error: journalErrorText(err) }));
      }
    })();
  }, [filters, tick]);

  useEffect(() => {
    const search = filtersToSearch(filters);
    window.history.replaceState(window.history.state, "", search ? `${JOURNAL_PATH}?${search}` : JOURNAL_PATH);
  }, [filters]);

  const change = useCallback((patch: Partial<JournalFilters>) => {
    setState((prev) => ({ ...prev, loaded: false, error: null }));
    setFilters((prev) => ({ ...prev, ...patch }));
  }, []);
  const reset = useCallback(() => change({ ...DEFAULT_FILTERS }), [change]);
  const retry = useCallback(() => {
    setState((prev) => ({ ...prev, loaded: false, error: null }));
    setTick((t) => t + 1);
  }, []);

  const loadMore = useCallback(async () => {
    const cursor = state.nextBefore;
    if (!cursor || loadingMore) return;
    const mine = generation.current;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const data = await fetchEvents(filters, { before: cursor });
      if (generation.current !== mine) return;
      setState((prev) => {
        const known = new Set(prev.items.map((i) => i.id));
        return { ...prev, items: [...prev.items, ...data.items.filter((i) => !known.has(i.id))], total: data.total, nextBefore: data.nextBefore, monthCostUsd: data.monthCostUsd };
      });
    } catch (err) {
      if (generation.current === mine) setMoreError(journalErrorText(err));
    } finally {
      setLoadingMore(false);
    }
  }, [filters, loadingMore, state.nextBefore]);

  return { filters, change, reset, retry, loadMore, loadingMore, moreError, ...state };
}
