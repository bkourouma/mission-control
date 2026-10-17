import { getEnv } from "@/lib/env";
import { HttpError } from "@/lib/http";
import { parseSerper, SERP_COUNTRY, SERP_LANGUAGE, type SerpResult } from "@/lib/serp";

/**
 * Lecture de la 1re page Google d'une recherche via Serper.dev (côté serveur ; la clé ne quitte jamais le serveur).
 * Une recherche = 1 crédit Serper (top 10, Côte d'Ivoire, en français).
 */

const ENDPOINT = "https://google.serper.dev/search";
const TIMEOUT_MS = 15_000;

export type SerpFetch = (query: string) => Promise<SerpResult[]>;
type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Ce que Serper a répondu, en français et avec la marche à suivre. Jamais la clé. */
export function explainSerperError(status: number, body: string): string {
  if (status === 401 || status === 403) return "Serper a refusé la clé (SERPER_API_KEY) : vérifie-la sur serper.dev → API Key.";
  if (status === 400 && /credit/i.test(body)) return "Plus de crédits Serper : recharge le compte sur serper.dev.";
  if (status === 429) return "Serper limite le nombre de recherches : réessaie dans une minute.";
  return `Serper a répondu une erreur (HTTP ${status}).`;
}

export function createSerper(apiKey: string, fetchImpl: FetchLike = fetch): SerpFetch {
  return async (query) => {
    let res: Response;
    try {
      res = await fetchImpl(ENDPOINT, {
        method: "POST",
        headers: { "X-API-KEY": apiKey, "Content-Type": "application/json" },
        body: JSON.stringify({ q: query, gl: SERP_COUNTRY, hl: SERP_LANGUAGE, num: 10 }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      console.error("[serper]", (err as Error)?.message ?? err);
      throw new HttpError(502, "Serper est injoignable depuis le serveur (réseau coupé ou délai dépassé).");
    }
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      console.error("[serper]", res.status, body.slice(0, 300));
      throw new HttpError(502, explainSerperError(res.status, body));
    }
    return parseSerper(await res.json());
  };
}

let shared: { key: string; client: SerpFetch } | null = null;

/** Client partagé ; null si SERPER_API_KEY n'est pas renseignée. */
export function sharedSerper(): SerpFetch | null {
  const key = getEnv().SERPER_API_KEY?.trim();
  if (!key) return null;
  if (shared?.key !== key) shared = { key, client: createSerper(key) };
  return shared.client;
}
