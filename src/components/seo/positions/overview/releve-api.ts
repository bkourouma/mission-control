/**
 * Appels de la route `/api/seo/<siteId>/positions/releve` (contrat : src/lib/seo/rank-releve-types.ts).
 *   GET  -> RelevesState
 *   POST { keywordIds, device, dryRun? } -> OnDemandResponse (dryRun : estimation et refus, rien n'est envoyé)
 * Les erreurs sont des JSON { error } en français (400/404/409/503), relayées par `ApiError.message`.
 */
import { ApiError, api } from "@/lib/api-client";
import type { OnDemandRequestBody, OnDemandResponse, RelevesState } from "@/lib/seo/rank-releve-types";

export const RELEVE_UNAVAILABLE_MESSAGE = "Le relevé à la demande n'est pas encore disponible sur ce serveur.";
export const RELEVE_GENERIC_ERROR_MESSAGE = "L'opération a échoué. Réessayez dans un instant.";

const url = (siteId: string) => `/api/seo/${encodeURIComponent(siteId)}/positions/releve`;

/** Message lisible : celui du serveur (français) ; 405 ou 404 sans message métier = fonction absente. */
export function releveErrorMessage(err: unknown): string {
  if (err instanceof ApiError && err.status === 405) return RELEVE_UNAVAILABLE_MESSAGE;
  return err instanceof Error && err.message ? err.message : RELEVE_GENERIC_ERROR_MESSAGE;
}

export function fetchReleves(siteId: string, signal?: AbortSignal): Promise<RelevesState> {
  return api<RelevesState>(url(siteId), { signal });
}

export function requestReleve(siteId: string, body: OnDemandRequestBody, signal?: AbortSignal): Promise<OnDemandResponse> {
  return api<OnDemandResponse>(url(siteId), { method: "POST", body, signal });
}
