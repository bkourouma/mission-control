import { getEnv } from "@/lib/env";
import { HttpError } from "@/lib/http";
import { createTtlCache } from "@/lib/ttl-cache";
import {
  mergeSeries,
  spanOf,
  type DetailDto,
  type MetricRow,
  type OverviewDto,
  type OverviewItem,
  type Range,
  type SiteInfo,
  type Totals,
} from "@/lib/analytics";

/**
 * Client Umami (https://umami.is) — lecture seule, côté serveur.
 * Umami auto-hébergé n'a pas de clé d'API : on se connecte avec un compte (POST /api/auth/login → jeton Bearer),
 * on garde le jeton en mémoire et on se reconnecte une fois si Umami répond 401.
 */

export interface UmamiConfig {
  url: string;
  username: string;
  password: string;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface UmamiClient {
  get<T>(path: string, params?: Record<string, string | number>): Promise<T>;
}

const TIMEOUT_MS = 10_000;

export function umamiConfig(env = getEnv()): UmamiConfig | null {
  if (!env.UMAMI_URL || !env.UMAMI_USERNAME || !env.UMAMI_PASSWORD) return null;
  return { url: env.UMAMI_URL.replace(/\/+$/, ""), username: env.UMAMI_USERNAME, password: env.UMAMI_PASSWORD };
}

export function createUmamiClient(config: UmamiConfig, fetchImpl: FetchLike = fetch): UmamiClient {
  let token: string | null = null;

  async function send(path: string, init: RequestInit): Promise<Response> {
    try {
      return await fetchImpl(`${config.url}${path}`, { ...init, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new HttpError(502, `Umami est injoignable (${config.url}). Vérifie qu'il tourne et que UMAMI_URL est correcte.`);
    }
  }

  async function login(): Promise<string> {
    const res = await send("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: config.username, password: config.password }),
    });
    if (res.status === 401) throw new HttpError(502, "Umami a refusé l'identifiant ou le mot de passe (UMAMI_USERNAME / UMAMI_PASSWORD).");
    if (!res.ok) throw new HttpError(502, `Umami a répondu ${res.status} à la connexion.`);
    const body = (await res.json().catch(() => null)) as { token?: string } | null;
    if (!body?.token) throw new HttpError(502, "Umami n'a pas renvoyé de jeton de connexion.");
    token = body.token;
    return token;
  }

  async function get<T>(path: string, params: Record<string, string | number> = {}): Promise<T> {
    const query = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
    const url = query ? `${path}?${query}` : path;
    for (let attempt = 0; attempt < 2; attempt++) {
      const bearer = token ?? (await login());
      const res = await send(url, { headers: { Authorization: `Bearer ${bearer}` } });
      if (res.status === 401 && attempt === 0) {
        token = null; // jeton expiré ou invalidé : on se reconnecte une fois
        continue;
      }
      if (!res.ok) throw new HttpError(502, `Umami a répondu ${res.status} (${path}).`);
      return (await res.json()) as T;
    }
    throw new HttpError(502, "Umami a refusé le jeton de connexion.");
  }

  return { get };
}

// ─────────────────────────────────────────────────────────────
// Lectures
// ─────────────────────────────────────────────────────────────

interface UmamiStats extends Totals {
  comparison?: unknown;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

function totalsOf(s: Partial<UmamiStats> | null | undefined): Totals {
  return { pageviews: num(s?.pageviews), visitors: num(s?.visitors), visits: num(s?.visits), bounces: num(s?.bounces), totaltime: num(s?.totaltime) };
}

export async function listSites(client: UmamiClient): Promise<SiteInfo[]> {
  const res = await client.get<{ data?: { id: string; name: string; domain: string | null }[] }>("/api/websites", { pageSize: 100 });
  return (res.data ?? []).map((w) => ({ id: w.id, name: w.name, domain: w.domain ?? "" })).sort((a, b) => a.name.localeCompare(b.name, "fr"));
}

async function fetchTotals(client: UmamiClient, id: string, startAt: number, endAt: number): Promise<Totals> {
  return totalsOf(await client.get<UmamiStats>(`/api/websites/${id}/stats`, { startAt, endAt }));
}

async function fetchActive(client: UmamiClient, id: string): Promise<number> {
  // « Visiteurs en ce moment » est un bonus : si l'appel échoue, on n'abandonne pas toute la page.
  try {
    return num((await client.get<{ visitors?: number }>(`/api/websites/${id}/active`)).visitors);
  } catch {
    return 0;
  }
}

async function fetchMetric(client: UmamiClient, id: string, type: string, startAt: number, endAt: number, limit: number): Promise<MetricRow[]> {
  const rows = await client.get<{ x: string | null; y: number }[]>(`/api/websites/${id}/metrics`, { startAt, endAt, type, limit });
  return (Array.isArray(rows) ? rows : []).map((r) => ({ label: r.x ?? "", value: num(r.y) }));
}

export async function siteOverview(client: UmamiClient, site: SiteInfo, range: Range, now: number, timeZone: string): Promise<OverviewItem> {
  const span = spanOf(range, now, timeZone);
  const [totals, previous, active] = await Promise.all([
    fetchTotals(client, site.id, span.startAt, span.endAt),
    fetchTotals(client, site.id, span.prevStartAt, span.prevEndAt),
    fetchActive(client, site.id),
  ]);
  return { ...site, totals, previous, active };
}

/** Visiteurs venus sans origine connue = ceux qu'aucun site référent n'explique (accès direct, lien dans une appli de messagerie…). */
function withDirect(referrers: MetricRow[], visitors: number): MetricRow[] {
  const named = referrers.filter((r) => r.label !== "");
  const direct = visitors - named.reduce((n, r) => n + r.value, 0);
  return (direct > 0 ? [...named, { label: "", value: direct }] : named).sort((a, b) => b.value - a.value);
}

export async function siteDetail(client: UmamiClient, site: SiteInfo, range: Range, now: number, timeZone: string): Promise<Omit<DetailDto, "configured" | "fetchedAt">> {
  const span = spanOf(range, now, timeZone);
  const { startAt, endAt } = span;
  const [totals, previous, active, series, pages, referrers, countries, devices, browsers] = await Promise.all([
    fetchTotals(client, site.id, startAt, endAt),
    fetchTotals(client, site.id, span.prevStartAt, span.prevEndAt),
    fetchActive(client, site.id),
    client.get<{ pageviews?: { x: string; y: number }[]; sessions?: { x: string; y: number }[] }>(`/api/websites/${site.id}/pageviews`, {
      startAt,
      endAt,
      unit: span.unit,
      timezone: timeZone,
    }),
    fetchMetric(client, site.id, "path", startAt, endAt, 10),
    fetchMetric(client, site.id, "referrer", startAt, endAt, 10),
    fetchMetric(client, site.id, "country", startAt, endAt, 10),
    fetchMetric(client, site.id, "device", startAt, endAt, 5),
    fetchMetric(client, site.id, "browser", startAt, endAt, 5),
  ]);
  return {
    range,
    unit: span.unit,
    site,
    totals,
    previous,
    active,
    series: mergeSeries(series.pageviews ?? [], series.sessions ?? [], span, timeZone),
    pages,
    referrers: withDirect(referrers, totals.visitors),
    countries,
    devices,
    browsers,
  };
}

// ─────────────────────────────────────────────────────────────
// Point d'entrée des routes : client unique + petit cache (le tableau se rafraîchit toutes les minutes, même onglet multiples)
// ─────────────────────────────────────────────────────────────

const CACHE_MS = 60_000;
const SITES_CACHE_MS = 5 * 60_000;
const cache = createTtlCache();
const cached = <T>(key: string, ttl: number, load: () => Promise<T>) => cache.get(key, ttl, load);

export function resetUmamiCache(): void {
  cache.clear();
}

let shared: { key: string; client: UmamiClient } | null = null;

/** Client partagé (garde le jeton entre deux requêtes) ; null si UMAMI_URL / USERNAME / PASSWORD manquent. */
export function sharedClient(): UmamiClient | null {
  const config = umamiConfig();
  if (!config) return null;
  const key = `${config.url}|${config.username}|${config.password}`;
  if (shared?.key !== key) shared = { key, client: createUmamiClient(config) };
  return shared.client;
}

export const serverTimeZone = () => process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

export async function getOverview(client: UmamiClient, range: Range): Promise<OverviewDto> {
  const sites = await cached("sites", SITES_CACHE_MS, () => listSites(client));
  const now = Date.now();
  const tz = serverTimeZone();
  const items = await cached(`overview:${range}`, CACHE_MS, () => Promise.all(sites.map((s) => siteOverview(client, s, range, now, tz))));
  return { configured: true, range, sites: items, fetchedAt: new Date().toISOString() };
}

/** Un site d'Umami d'après son identifiant ; null s'il n'existe pas. */
export async function findSite(client: UmamiClient, id: string): Promise<SiteInfo | null> {
  let site = (await cached("sites", SITES_CACHE_MS, () => listSites(client))).find((s) => s.id === id);
  if (!site) {
    // Site ajouté dans Umami depuis moins de 5 min : on relit la liste avant de conclure qu'il n'existe pas.
    cache.delete("sites");
    site = (await cached("sites", SITES_CACHE_MS, () => listSites(client))).find((s) => s.id === id);
  }
  return site ?? null;
}

export async function getDetail(client: UmamiClient, id: string, range: Range): Promise<DetailDto | null> {
  const found = await findSite(client, id);
  if (!found) return null;
  const tz = serverTimeZone();
  const detail = await cached(`detail:${id}:${range}`, CACHE_MS, () => siteDetail(client, found, range, Date.now(), tz));
  return { configured: true, ...detail, fetchedAt: new Date().toISOString() };
}
