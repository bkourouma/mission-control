/**
 * Client PageSpeed Insights v5 (lot 3 « vitesse »).
 * - un seul appel à la fois (file interne) avec une pause entre deux appels ;
 * - nouvelles tentatives limitées sur 429 / 5xx / erreur réseau, en respectant Retry-After ;
 * - quota dépassé = arrêt de la série (`reason: "quota"`) ;
 * - la clé d'API n'apparaît jamais dans un message, un journal ou une exception.
 */
import type { SpeedDevice } from "../audit/types-speed";
import {
  PSI_STRATEGY,
  type PagespeedClient,
  type PagespeedKeyState,
  type PagespeedResult,
  type PsiTransport,
  type PsiTransportRequest,
  type PsiTransportResponse,
} from "./types";

const PSI_ENDPOINT = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed";
const MAX_RETRY_DELAY_MS = 60_000;
const MAX_GOOGLE_MESSAGE = 200;

export type PagespeedClientOptions = {
  transport?: PsiTransport;
  /** `undefined` : lit PAGESPEED_API_KEY à chaque appel ; `null` ou chaîne vide : pas de clé. */
  apiKey?: string | null;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number; // 90_000
  maxRetries?: number; // 2 nouvelles tentatives
  baseRetryDelayMs?: number; // 2000, doublé à chaque tentative
  pauseMs?: number; // 1000 entre deux appels
  locale?: string; // « fr »
};

/** Remplace la clé et toute sous-chaîne « key=… » par « *** ». */
export function redactSecret(text: string, apiKey: string | null | undefined): string {
  let out = text;
  if (apiKey) out = out.split(apiKey).join("***");
  return out.replace(/(^|[?&;\s"'])key=[^&\s"'<>]*/gi, "$1key=***");
}

function readKey(explicit: string | null | undefined): string | null {
  const raw = explicit === undefined ? process.env.PAGESPEED_API_KEY : explicit;
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  return trimmed === "" ? null : trimmed;
}

export function getPagespeedKeyState(): PagespeedKeyState {
  if (readKey(undefined)) return { configured: true, message: null };
  return {
    configured: false,
    message:
      "Aucune clé PageSpeed n'est renseignée : les mesures fonctionnent, mais avec un quota réduit. " +
      "Pour l'élargir, renseignez la variable d'environnement PAGESPEED_API_KEY du serveur.",
  };
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Nettoie un texte venu de Google ou du transport : clé masquée, espaces réduits, longueur limitée. */
function cleanText(text: string, apiKey: string | null): string {
  const clean = redactSecret(text, apiKey).replace(/\s+/g, " ").trim();
  return clean.length > MAX_GOOGLE_MESSAGE ? `${clean.slice(0, MAX_GOOGLE_MESSAGE)}…` : clean;
}

function googleMessage(body: unknown, apiKey: string | null): string | null {
  if (!isObject(body) || !isObject(body.error)) return null;
  const message = body.error.message;
  if (typeof message !== "string" || message.trim() === "") return null;
  return cleanText(message, apiKey);
}

function indicatesQuota(body: unknown): boolean {
  if (!isObject(body) || !isObject(body.error)) return false;
  if (body.error.status === "RESOURCE_EXHAUSTED") return true;
  return typeof body.error.message === "string" && /quota/i.test(body.error.message);
}

function quotaMessage(hasKey: boolean): string {
  return hasKey
    ? "Le quota journalier de la clé PageSpeed est atteint : la série reprendra plus tard."
    : "Le quota PageSpeed est atteint. Renseignez la variable d'environnement PAGESPEED_API_KEY du serveur pour obtenir un quota plus large ; la série reprendra plus tard.";
}

function failureMessage(status: number, body: unknown, apiKey: string | null): string {
  const detail = googleMessage(body, apiKey);
  const suffix = detail ? ` : ${detail}` : "";
  if (status === 403) return `La clé PageSpeed est refusée par Google (code 403)${suffix}`;
  if (status >= 500) return `PageSpeed est momentanément indisponible (code ${status})${suffix}`;
  return `PageSpeed n'a pas pu analyser cette page (code ${status})${suffix}`;
}

export function createPagespeedClient(options: PagespeedClientOptions = {}): PagespeedClient {
  const transport = options.transport ?? createFetchTransport();
  const sleep = options.sleep ?? defaultSleep;
  const timeoutMs = options.timeoutMs ?? 90_000;
  const maxRetries = options.maxRetries ?? 2;
  const baseRetryDelayMs = options.baseRetryDelayMs ?? 2000;
  const pauseMs = options.pauseMs ?? 1000;
  const locale = options.locale ?? "fr";

  let tail: Promise<unknown> = Promise.resolve();
  let started = false;

  const retryDelay = (attempt: number, retryAfterMs: number | null): number => {
    const wanted = retryAfterMs !== null && retryAfterMs >= 0 ? retryAfterMs : baseRetryDelayMs * 2 ** attempt;
    return Math.min(wanted, MAX_RETRY_DELAY_MS);
  };

  async function execute(pageUrl: string, device: SpeedDevice): Promise<PagespeedResult> {
    if (started) await sleep(pauseMs);
    started = true;

    const apiKey = readKey(options.apiKey);
    const request: PsiTransportRequest = { pageUrl, strategy: PSI_STRATEGY[device], locale, apiKey, timeoutMs };

    for (let attempt = 0; ; attempt++) {
      const last = attempt >= maxRetries;
      let response: PsiTransportResponse;
      try {
        response = await transport(request);
      } catch (err) {
        if (last) {
          const reason = err instanceof Error ? cleanText(err.message, apiKey) : "";
          return {
            ok: false,
            reason: "failed",
            message: reason ? `PageSpeed est injoignable : ${reason}` : "PageSpeed est injoignable.",
          };
        }
        await sleep(retryDelay(attempt, null));
        continue;
      }

      const { status, body } = response;
      if (status >= 200 && status < 300) {
        if (isObject(body)) return { ok: true, body };
        return { ok: false, reason: "failed", message: "La réponse de PageSpeed est illisible (corps non JSON)." };
      }
      if (status === 429) {
        if (indicatesQuota(body) || last) return { ok: false, reason: "quota", message: quotaMessage(apiKey !== null) };
        await sleep(retryDelay(attempt, response.retryAfterMs));
        continue;
      }
      // Google signale parfois un quota dépassé par un 403 (« rateLimitExceeded », « Daily Limit Exceeded »).
      if (status === 403 && (indicatesQuota(body) || /limit\s*exceeded|ratelimit/i.test(googleMessage(body, null) ?? ""))) {
        return { ok: false, reason: "quota", message: quotaMessage(apiKey !== null) };
      }
      if (status >= 500 && !last) {
        await sleep(retryDelay(attempt, response.retryAfterMs));
        continue;
      }
      return { ok: false, reason: "failed", message: failureMessage(status, body, apiKey) };
    }
  }

  return {
    run(pageUrl, device) {
      // File : chaque appel attend la fin du précédent, quelle que soit son issue.
      const result = tail.then(() => execute(pageUrl, device));
      tail = result.catch(() => undefined);
      return result.catch(() => ({
        ok: false as const,
        reason: "failed" as const,
        message: "PageSpeed n'a pas pu analyser cette page.",
      }));
    },
  };
}

let sharedClient: PagespeedClient | null = null;

/** Mesure une page via le client partagé du processus (une seule file) ; avec `options`, via un client neuf. */
export function runPagespeed(
  pageUrl: string,
  device: SpeedDevice,
  options?: PagespeedClientOptions,
): Promise<PagespeedResult> {
  if (options) return createPagespeedClient(options).run(pageUrl, device);
  sharedClient ??= createPagespeedClient();
  return sharedClient.run(pageUrl, device);
}

function parseRetryAfter(header: string | null): number | null {
  if (!header) return null;
  const value = header.trim();
  if (/^\d+(\.\d+)?$/.test(value)) return Math.round(Number(value) * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}

/** Transport par défaut : GET sur l'API PageSpeed. Ne met jamais l'adresse complète (avec clé) dans un message. */
export function createFetchTransport(options: { endpoint?: string } = {}): PsiTransport {
  const endpoint = options.endpoint ?? PSI_ENDPOINT;
  return async (req) => {
    const url = new URL(endpoint);
    url.searchParams.set("url", req.pageUrl);
    url.searchParams.set("strategy", req.strategy);
    url.searchParams.set("category", "performance");
    url.searchParams.set("locale", req.locale);
    // La clé voyage dans l'en-tête, jamais dans l'adresse (journaux, proxys, messages d'erreur).
    const headers: Record<string, string> = {};
    if (req.apiKey) headers["X-Goog-Api-Key"] = req.apiKey;

    try {
      const res = await fetch(url, { method: "GET", headers, signal: AbortSignal.timeout(req.timeoutMs) });
      const text = await res.text();
      let body: unknown = null;
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
      return { status: res.status, body, retryAfterMs: parseRetryAfter(res.headers.get("retry-after")) };
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      if (name === "TimeoutError" || name === "AbortError") {
        throw new Error(`Délai de ${Math.ceil(req.timeoutMs / 1000)} s dépassé`);
      }
      throw new Error("Connexion impossible à PageSpeed");
    }
  };
}
