import { getEnv } from "@/lib/env";
import { HttpError } from "@/lib/http";

/**
 * Client Bing Webmaster Tools — lecture côté serveur avec la clé d'API du compte (Bing Webmaster → Paramètres → Accès API).
 * Protocole JSON : GET https://ssl.bing.com/webmaster/api.svc/json/<Méthode>?apikey=…&siteUrl=…, réponse { "d": … }.
 * La clé passe dans l'adresse : elle n'apparaît JAMAIS dans un message d'erreur ni dans les journaux.
 */

export const BING_API_BASE = "https://ssl.bing.com/webmaster/api.svc/json";
const TIMEOUT_MS = 30_000;

export interface BingClient {
  get<T>(method: string, params?: Record<string, string>): Promise<T>;
}

/** Codes d'erreur Bing (ErrorCode) et leur explication en français, avec la marche à suivre. */
export function explainBingError(status: number, body: unknown): string {
  const b = (body && typeof body === "object" ? body : {}) as { ErrorCode?: unknown; Message?: unknown };
  const code = typeof b.ErrorCode === "number" ? b.ErrorCode : null;
  const message = typeof b.Message === "string" ? b.Message : "";
  if (code === 3 || /invalidapikey/i.test(message)) {
    return "Bing a refusé la clé d'API : vérifiez BING_WEBMASTER_API_KEY (Bing Webmaster Tools → Paramètres → Accès API ; une clé régénérée remplace l'ancienne).";
  }
  if (code === 4 || code === 5 || /throttle/i.test(message)) return "Bing limite le nombre de requêtes : la collecte reprendra plus tard.";
  if (code === 14 || code === 13 || /notauthorized|notallowed/i.test(message)) {
    return "Bing refuse l'accès à ce site avec cette clé : le site doit être ajouté et vérifié dans le compte Bing Webmaster Tools qui a créé la clé.";
  }
  if (code === 6 || /userblocked/i.test(message)) return "Le compte Bing Webmaster Tools est bloqué : connectez-vous à Bing Webmaster Tools pour voir pourquoi.";
  if (code === 7 || code === 8 || code === 11 || /invalidurl|invalidparameter|notfound/i.test(message)) {
    return "Bing ne reconnaît pas l'adresse du site demandée : vérifiez que le site est bien ajouté dans Bing Webmaster Tools.";
  }
  if (code === 16 || /deprecated/i.test(message)) return "Bing indique que cette fonction de son API n'est plus disponible.";
  if (status === 401 || status === 403) return "Bing refuse l'accès (clé d'API invalide ou sans droit sur ce site).";
  return `Bing a répondu une erreur${status ? ` (HTTP ${status}${code !== null ? `, code ${code}` : ""})` : ""}.`;
}

export function createBingClient(apiKey: string, fetchImpl: typeof fetch = fetch): BingClient {
  return {
    async get<T>(method: string, params: Record<string, string> = {}): Promise<T> {
      const url = new URL(`${BING_API_BASE}/${method}`);
      url.searchParams.set("apikey", apiKey);
      for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
      let res: Response;
      try {
        res = await fetchImpl(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
      } catch (err) {
        console.error(`[bing] ${method} :`, (err as Error)?.name ?? "erreur réseau"); // jamais l'adresse (elle contient la clé)
        throw new HttpError(502, "Bing Webmaster Tools est injoignable depuis le serveur (réseau coupé ou délai dépassé).");
      }
      const text = await res.text();
      let body: unknown = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = null;
      }
      if (!res.ok) {
        console.error(`[bing] ${method} : HTTP ${res.status}`);
        throw new HttpError(502, explainBingError(res.status, body));
      }
      if (!body || typeof body !== "object" || !("d" in body)) throw new HttpError(502, `Bing a renvoyé une réponse illisible pour ${method}.`);
      return (body as { d: T }).d;
    },
  };
}

let shared: { key: string; client: BingClient } | null = null;

/** Client partagé ; null si BING_WEBMASTER_API_KEY n'est pas renseignée. */
export function sharedBingClient(): BingClient | null {
  const key = getEnv().BING_WEBMASTER_API_KEY?.trim() ?? "";
  if (!key) return null;
  if (shared?.key !== key) shared = { key, client: createBingClient(key) };
  return shared.client;
}

export function bingConfigured(): boolean {
  return Boolean(getEnv().BING_WEBMASTER_API_KEY?.trim());
}
