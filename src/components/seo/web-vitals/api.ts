import type { WebVitalsKeyStateDto, WebVitalsOverviewDto, WebVitalsPeriod } from "@/lib/seo/web-vitals/api-types";
import { apiErrorMessage } from "./logic";

export class VitalsApiError extends Error {}

const base = (siteId: string) => `/api/seo/${encodeURIComponent(siteId)}/vitesse-reelle`;

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) }, cache: "no-store" });
  } catch {
    throw new VitalsApiError(apiErrorMessage(0, null));
  }
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) throw new VitalsApiError(apiErrorMessage(res.status, body));
  return body as T;
}

export const fetchOverview = (siteId: string, days: WebVitalsPeriod): Promise<WebVitalsOverviewDto> => call(`${base(siteId)}?jours=${days}`);
export const createKey = (siteId: string) => call<{ key: WebVitalsKeyStateDto }>(base(siteId), { method: "POST", body: JSON.stringify({ action: "create" }) }).then((r) => r.key);
export const regenerateKey = (siteId: string) => call<{ key: WebVitalsKeyStateDto }>(base(siteId), { method: "POST", body: JSON.stringify({ action: "regenerate" }) }).then((r) => r.key);
export const revokeKey = (siteId: string) => call<{ key: WebVitalsKeyStateDto }>(base(siteId), { method: "DELETE" }).then((r) => r.key);
