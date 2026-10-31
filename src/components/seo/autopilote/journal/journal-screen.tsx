"use client";

import { FiltersBar } from "./filters-bar";
import { JournalView } from "./journal-view";
import { hasActiveFilters } from "./logic";
import type { JournalFilters } from "./types";
import { useJournal } from "./use-journal";

/** Écran « Journal des actions » : filtres dans l'adresse, liste paginée par curseur, coût du mois. */
export function JournalScreen({ initialFilters }: { initialFilters: JournalFilters }) {
  const j = useJournal(initialFilters);
  return (
    <JournalView
      loaded={j.loaded}
      error={j.error}
      items={j.items}
      total={j.total}
      monthCostUsd={j.monthCostUsd}
      hasMore={j.nextBefore !== null}
      loadingMore={j.loadingMore}
      moreError={j.moreError}
      filtered={hasActiveFilters(j.filters)}
      filtersSlot={<FiltersBar filters={j.filters} sites={j.sites} onChange={j.change} onReset={j.reset} />}
      onRetry={j.retry}
      onLoadMore={() => void j.loadMore()}
      onReset={j.reset}
    />
  );
}
