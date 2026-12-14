/**
 * Appels de la route `/api/seo/<siteId>/positions/releve-quotidien`.
 *   GET -> { status: DailyStatus }
 *   PUT { enabled?, monthlyCapUsd?, confirmedQuoteUsd? } -> { status } ; 409 { error, code, quote } si le devis n'est pas (ou plus) confirmé.
 */
import { api } from "@/lib/api-client";
import type { DailyStatus } from "./releve-quotidien-logic";

const url = (siteId: string) => `/api/seo/${encodeURIComponent(siteId)}/positions/releve-quotidien`;

export async function fetchDailyStatus(siteId: string, signal?: AbortSignal): Promise<DailyStatus> {
  return (await api<{ status: DailyStatus }>(url(siteId), { signal })).status;
}

export async function saveDailySettings(siteId: string, body: { enabled?: boolean; monthlyCapUsd?: number; confirmedQuoteUsd?: number }): Promise<DailyStatus> {
  return (await api<{ status: DailyStatus }>(url(siteId), { method: "PUT", body })).status;
}
