import { api } from "@/lib/api-client";
import type { GlobalPolicyPatch, SitePolicyPatch } from "@/lib/seo/autopilote/schemas";
import type { GlobalPolicyResponse, SitePolicyResponse, SuspensionAction } from "./types";

/** Appels des écrans de réglage de l'autopilote (navigateur). Les échecs sont des `ApiError` avec un message en français. */

const enc = encodeURIComponent;

export const fetchGlobalPolicy = () => api<GlobalPolicyResponse>("/api/seo/autopilote/politique");

export const saveGlobalPolicy = (patch: GlobalPolicyPatch) =>
  api<GlobalPolicyResponse>("/api/seo/autopilote/politique", { method: "PUT", body: patch });

export const fetchSitePolicy = (siteId: string) => api<SitePolicyResponse>(`/api/seo/${enc(siteId)}/autopilote/politique`);

export const saveSitePolicy = (siteId: string, patch: SitePolicyPatch) =>
  api<SitePolicyResponse>(`/api/seo/${enc(siteId)}/autopilote/politique`, { method: "PUT", body: patch });

/** Suspend ou reprend les fusions d'un site ; `motif` (facultatif) n'est utilisé que pour suspendre. */
export const changeSiteSuspension = (siteId: string, action: SuspensionAction, motif?: string) =>
  api<SitePolicyResponse>(`/api/seo/${enc(siteId)}/autopilote/politique/suspension`, {
    method: "POST",
    body: motif?.trim() ? { action, motif: motif.trim() } : { action },
  });
