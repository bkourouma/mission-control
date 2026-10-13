"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import { isActive } from "@/lib/claude-run-events";
import type { RunDto, SiteRepoDto } from "@/lib/types";

export const auditsKey = (siteId: string) => ["seo-audits", siteId] as const;
export const siteRepoKey = (siteId: string) => ["site-repo", siteId] as const;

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

export function useInvalidateSeo() {
  const qc = useQueryClient();
  return (siteId: string) => {
    void qc.invalidateQueries({ queryKey: auditsKey(siteId) });
    void qc.invalidateQueries({ queryKey: siteRepoKey(siteId) });
  };
}
