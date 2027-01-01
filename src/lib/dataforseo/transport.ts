import { DATAFORSEO_BASE_URL, DATAFORSEO_LIVE_SERP_TIMEOUT_MS, DATAFORSEO_TIMEOUT_MS, type DataForSeoCredentials } from "./config";
import { DataForSeoApiError } from "./errors";

/** Transport HTTP injectable : les tests en fournissent un simulé, aucun réseau. */
export interface TransportRequest {
  method: "GET" | "POST";
  path: string;
  body?: unknown;
}
export interface TransportResponse {
  status: number;
  json: unknown;
}
export type Transport = (req: TransportRequest) => Promise<TransportResponse>;

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Délai d'attente selon l'appel : les SERP en direct, plus lentes (`resolve_goto_urls`), ont un délai plus long. */
export function requestTimeoutMs(path: string): number {
  return /^\/serp\/.+\/live\//.test(path) ? DATAFORSEO_LIVE_SERP_TIMEOUT_MS : DATAFORSEO_TIMEOUT_MS;
}

/** En-tête Authorization Basic (jamais journalisé). */
export function basicAuthHeader(credentials: DataForSeoCredentials): string {
  return `Basic ${Buffer.from(`${credentials.login}:${credentials.password}`, "utf8").toString("base64")}`;
}

export function createFetchTransport(credentials: DataForSeoCredentials, fetchImpl: FetchLike = fetch): Transport {
  const authorization = basicAuthHeader(credentials);
  return async ({ method, path, body }) => {
    let res: Response;
    try {
      res = await fetchImpl(`${DATAFORSEO_BASE_URL}${path}`, {
        method,
        headers: { Authorization: authorization, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(requestTimeoutMs(path)),
      });
    } catch (err) {
      const name = (err as { name?: string } | null)?.name;
      if (name === "TimeoutError" || name === "AbortError") {
        throw new DataForSeoApiError("timeout", "DataForSEO n'a pas répondu à temps : réessayez dans quelques minutes.", { retryable: true });
      }
      throw new DataForSeoApiError("network", "DataForSEO est injoignable depuis le serveur (réseau coupé).", { retryable: true });
    }
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    return { status: res.status, json };
  };
}
