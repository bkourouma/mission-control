"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import { isActive } from "@/lib/claude-run-events";
import type { KeywordsDto } from "@/lib/serp";
import type { AutopilotDto, RunDto, SiteRepoDto } from "@/lib/types";

export const auditsKey = (siteId: string) => ["seo-audits", siteId] as const;
export const siteRepoKey = (siteId: string) => ["site-repo", siteId] as const;
export const autopilotKey = (siteId: string) => ["seo-autopilot", siteId] as const;
export const keywordsKey = (siteId: string) => ["seo-keywords", siteId] as const;

/** Les dernières analyses SEO d'un site : rafraîchies vite tant que l'une d'elles est en cours. */
export function useAudits(siteId: string) {
  return useQuery({
    queryKey: auditsKey(siteId),
    queryFn: () => api<RunDto[]>(`/api/analytics/${siteId}/audits`),
    refetchInterval: (q) => (q.state.data?.some((r) => isActive(r.status)) ? 4_000 : 60_000),
  });
}

/** Le dépôt GitHub qui contient le code du site (pour confier une recommandation à Claude). */
export function useSiteRepo(siteId: string | null) {
  return useQuery({
    queryKey: siteRepoKey(siteId ?? ""),
    queryFn: () => api<SiteRepoDto>(`/api/analytics/${siteId}/repo`),
    enabled: !!siteId,
  });
}

/** Mots-clés objectifs, propositions de Claude, concurrents et part de visibilité (relevés une fois par semaine). */
export function useKeywords(siteId: string | null) {
  return useQuery({
    queryKey: keywordsKey(siteId ?? ""),
    queryFn: () => api<KeywordsDto>(`/api/analytics/${siteId}/keywords`),
    enabled: !!siteId,
    staleTime: 60_000,
  });
}

/** Réglages et état du pilote automatique du site. */
export function useAutopilot(siteId: string | null) {
  return useQuery({
    queryKey: autopilotKey(siteId ?? ""),
    queryFn: () => api<AutopilotDto>(`/api/analytics/${siteId}/autopilot`),
    enabled: !!siteId,
    refetchInterval: 60_000,
  });
}

export function useInvalidateSeo() {
  const qc = useQueryClient();
  return (siteId: string) => {
    void qc.invalidateQueries({ queryKey: auditsKey(siteId) });
    void qc.invalidateQueries({ queryKey: siteRepoKey(siteId) });
    void qc.invalidateQueries({ queryKey: keywordsKey(siteId) });
    void qc.invalidateQueries({ queryKey: autopilotKey(siteId) });
  };
}
