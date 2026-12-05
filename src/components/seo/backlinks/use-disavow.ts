"use client";

/** Liste de désaveu du site pour les tableaux : lecture, repérage des lignes déjà ajoutées, mise à jour après un ajout. */
import { useCallback, useMemo } from "react";
import { disavowIndex, disavowListUrl, type DisavowEntry, type DisavowList } from "./disavow-logic";
import { useFetched } from "./use-fetched";

export function useDisavow(siteId: string) {
  const { data, loading, error, retry, replace } = useFetched<DisavowList>(disavowListUrl(siteId));
  const index = useMemo(() => disavowIndex(data?.items), [data]);
  const added = useCallback(
    (entry: DisavowEntry) => {
      const items = [entry, ...(data?.items ?? []).filter((e) => e.id !== entry.id)];
      replace({ items, total: items.length });
    },
    [data, replace],
  );
  return { index, loading, error, retry, added };
}
