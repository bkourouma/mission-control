"use client";

import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { CampaignDetailDto, CampaignDto, ContactDetailDto, ContactListDto, CrmOverviewDto, EventDetailDto, EventDto, ProductDto, SiteOptionDto } from "@/lib/crm/dto";

/** Les prospects et les événements bougent à la main, pas à la seconde : on rafraîchit à la demande (après chaque action) et toutes les minutes. */
const REFRESH_MS = 60_000;

export const CRM_KEY = ["crm"] as const;

export interface ContactFilters {
  q?: string;
  status?: string;
  source?: string;
  tag?: string;
  productId?: string;
  eventId?: string;
  due?: boolean;
  archived?: boolean;
  take?: number;
}

function qs(params: Record<string, string | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) sp.set(k, v);
  const s = sp.toString();
  return s ? `?${s}` : "";
}

export function useCrmOverview() {
  return useQuery({ queryKey: [...CRM_KEY, "overview"], queryFn: () => api<CrmOverviewDto>("/api/crm"), refetchInterval: REFRESH_MS });
}

export function useContacts(f: ContactFilters) {
  const query = qs({ q: f.q, status: f.status, source: f.source, tag: f.tag, productId: f.productId, eventId: f.eventId, due: f.due ? "1" : undefined, archived: f.archived ? "1" : undefined });
  return useQuery({ queryKey: [...CRM_KEY, "contacts", query], queryFn: () => api<ContactListDto>(`/api/crm/contacts${query}`), placeholderData: keepPreviousData, refetchInterval: REFRESH_MS });
}

export function useContactDetail(id: string) {
  return useQuery({ queryKey: [...CRM_KEY, "contact", id], queryFn: () => api<ContactDetailDto>(`/api/crm/contacts/${id}`), retry: false });
}

export function useProducts(includeArchived = false) {
  return useQuery({
    queryKey: [...CRM_KEY, "products", includeArchived],
    queryFn: () => api<{ products: ProductDto[]; sites: SiteOptionDto[] }>(`/api/products${includeArchived ? "?archived=1" : ""}`),
  });
}

export function useEvents(when: "upcoming" | "past" | "all" = "all", campaignId?: string) {
  const query = qs({ when, campaignId });
  return useQuery({ queryKey: [...CRM_KEY, "events", query], queryFn: () => api<{ events: EventDto[] }>(`/api/events${query}`), placeholderData: keepPreviousData, refetchInterval: REFRESH_MS });
}

export function useEventDetail(id: string) {
  return useQuery({ queryKey: [...CRM_KEY, "event", id], queryFn: () => api<EventDetailDto>(`/api/events/${id}`), retry: false, refetchInterval: REFRESH_MS });
}

export function useCampaigns() {
  return useQuery({ queryKey: [...CRM_KEY, "campaigns"], queryFn: () => api<{ campaigns: CampaignDto[] }>("/api/campaigns"), refetchInterval: REFRESH_MS });
}

export function useCampaignDetail(id: string) {
  return useQuery({ queryKey: [...CRM_KEY, "campaign", id], queryFn: () => api<CampaignDetailDto>(`/api/campaigns/${id}`), retry: false });
}

/** À appeler après toute modification : tout ce qui touche au CRM est relu (les compteurs se recoupent d'une page à l'autre). */
export function useInvalidateCrm() {
  const qc = useQueryClient();
  return () => void qc.invalidateQueries({ queryKey: CRM_KEY });
}
