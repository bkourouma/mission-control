"use client";

/**
 * Liste des sites pour les écrans « Automatisations » et « Journal » : noms lisibles des sites (les routes du centre ne
 * renvoient que des identifiants). Source : `GET /api/seo/sites?archives=1` (existante), triée par nom.
 */
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { SitesListDto } from "@/lib/seo/sites-types";

export interface CentreSiteRef {
  id: string;
  name: string;
  domain: string;
  archived: boolean;
}

export const CENTRE_SITES_QUERY_KEY = ["seo", "superviseur", "centre", "sites"] as const;

export async function fetchCentreSites(): Promise<CentreSiteRef[]> {
  const res = await api<SitesListDto>("/api/seo/sites?archives=1");
  return res.sites.map((s) => ({ id: s.id, name: s.name, domain: s.domain, archived: s.archived }));
}

/** Sites (archivés inclus, marqués `archived`). Un échec de chargement n'est pas bloquant : les écrans retombent sur l'identifiant. */
export function useCentreSites() {
  return useQuery({ queryKey: CENTRE_SITES_QUERY_KEY, queryFn: fetchCentreSites, retry: false, refetchOnWindowFocus: false, staleTime: 60_000 });
}

/** Nom affichable d'un site : son nom, sinon son identifiant. */
export function siteLabel(sites: readonly CentreSiteRef[] | undefined, siteId: string): string {
  return sites?.find((s) => s.id === siteId)?.name ?? siteId;
}
