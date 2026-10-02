"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { DetailDto, NotConfiguredDto, OverviewDto, Range } from "@/lib/analytics";
import { api } from "@/lib/api-client";
import type { KeywordDto, SearchDto, SearchNotConfiguredDto, SearchUnavailableDto } from "@/lib/search";

/** Les chiffres d'Umami bougent peu : une minute suffit (le serveur met aussi en cache 60 s). */
const REFRESH_MS = 60_000;

/** `keepPreviousData` : en changeant de période, l'ancien graphique reste affiché (estompé) au lieu de sauter. */
export function useOverview(range: Range) {
  return useQuery({
    queryKey: ["analytics", range],
    queryFn: () => api<OverviewDto | NotConfiguredDto>(`/api/analytics?range=${range}`),
    refetchInterval: REFRESH_MS,
    placeholderData: keepPreviousData,
  });
}

/** Réponses possibles de la lecture Search Console : données, « pas de propriété / pas de domaine », ou non configuré. */
export type SearchResponse = SearchDto | SearchUnavailableDto | SearchNotConfiguredDto;

/**
 * Mots-clés et positions Google d'un site. Données quotidiennes avec 2-3 jours de retard : on ne rafraîchit que toutes les
 * 15 min, et sans nouvel essai automatique (un refus de Google — accès, API désactivée — ne se règle pas en réessayant).
 */
export function useSearch(id: string, range: Range) {
  return useQuery({
    queryKey: ["analytics", "search", id, range],
    queryFn: () => api<SearchResponse>(`/api/analytics/${id}/search?range=${range}`),
    refetchInterval: 15 * 60_000,
    placeholderData: keepPreviousData,
    retry: false,
  });
}

/** Position d'un mot-clé jour par jour ; ne se charge que lorsqu'on l'ouvre. */
export function useKeyword(id: string, query: string | null, range: Range) {
  return useQuery({
    queryKey: ["analytics", "keyword", id, query, range],
    queryFn: () => api<KeywordDto | SearchUnavailableDto | SearchNotConfiguredDto>(`/api/analytics/${id}/search/keyword?q=${encodeURIComponent(query ?? "")}&range=${range}`),
    enabled: query !== null,
    retry: false,
  });
}

export function useSiteDetail(id: string, range: Range) {
  return useQuery({
    queryKey: ["analytics", "site", id, range],
    queryFn: () => api<DetailDto | NotConfiguredDto>(`/api/analytics/${id}?range=${range}`),
    refetchInterval: REFRESH_MS,
    placeholderData: keepPreviousData,
  });
}
