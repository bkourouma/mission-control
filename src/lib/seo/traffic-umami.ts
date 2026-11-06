/**
 * Lecture Umami pour l'écran « Trafic » du module SEO (serveur) : visites d'une période arbitraire (jours AAAA-MM-JJ),
 * avec comparaison à la période précédente. `loadUmamiSection` ne lève jamais : Umami absent, non lié ou en panne
 * donne un état explicite, jamais une exception.
 */
import type { MetricRow } from "@/lib/analytics";
import { HttpError } from "@/lib/http";
import { computeDelta, eachDay } from "@/lib/seo/period";
import type { UmamiSectionDto } from "@/lib/seo/traffic-types";
import type { DateRange, IsoDate, ResolvedPeriod, TrendPoint, TrendSeries } from "@/lib/seo/types";
import { createTtlCache } from "@/lib/ttl-cache";
import { findSite, serverTimeZone, sharedClient, type UmamiClient } from "@/lib/umami";

const CACHE_MS = 60_000;
const METRIC_LIMIT = 10;
const cache = createTtlCache();

/** Vide le cache de 60 s (tests). */
export function resetTrafficUmamiCache(): void {
  cache.clear();
}

// ── Dates → bornes en millisecondes ─────────────────────────

/** Décalage (ms) du fuseau par rapport à UTC à l'instant donné : heure locale lue comme UTC − instant. */
function zoneOffset(ms: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(ms);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const local = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return local - Math.floor(ms / 1000) * 1000;
}

/** Instant du minuit LOCAL (fuseau donné) du jour AAAA-MM-JJ ; gère les fuseaux à décalage et les changements d'heure. */
export function startOfLocalDay(day: IsoDate, timeZone: string): number {
  const [y, m, d] = day.split("-").map(Number);
  const wall = Date.UTC(y, m - 1, d);
  let t = wall - zoneOffset(wall, timeZone);
  // Deuxième passe : le décalage au moment réel de minuit peut différer de celui de l'estimation (changement d'heure).
  t = wall - zoneOffset(t, timeZone);
  return t;
}

function nextDay(day: IsoDate): IsoDate {
  return new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

/** Bornes Umami d'un intervalle de jours entiers : minuit local du premier jour → dernière milliseconde du dernier jour, bornée à `now`. */
export function dayRangeToBounds(range: DateRange, timeZone: string, now: number): { startAt: number; endAt: number } {
  const startAt = startOfLocalDay(range.from, timeZone);
  const endOfLast = startOfLocalDay(nextDay(range.to), timeZone) - 1;
  return { startAt, endAt: Math.min(endOfLast, Math.max(now, startAt)) };
}

// ── Lectures ────────────────────────────────────────────────

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

interface Totals3 {
  visitors: number;
  visits: number;
  pageviews: number;
}

type Bounds = { startAt: number; endAt: number };

async function fetchTotals(client: UmamiClient, id: string, b: Bounds): Promise<Totals3> {
  const s = await client.get<Record<string, unknown>>(`/api/websites/${id}/stats`, { startAt: b.startAt, endAt: b.endAt });
  return { visitors: num(s?.visitors), visits: num(s?.visits), pageviews: num(s?.pageviews) };
}

/** Visites par jour (sessions Umami) : une valeur par jour de l'intervalle, les jours sans visite à 0. */
async function fetchDailyVisits(client: UmamiClient, id: string, range: DateRange, b: Bounds, timeZone: string): Promise<TrendPoint[]> {
  const res = await client.get<{ sessions?: { x: string; y: number }[] }>(`/api/websites/${id}/pageviews`, {
    startAt: b.startAt,
    endAt: b.endAt,
    unit: "day",
    timezone: timeZone,
  });
  // Clé = les 10 premiers caractères (AAAA-MM-JJ), quel que soit le format d'heure derrière.
  const byDay = new Map<string, number>();
  for (const p of Array.isArray(res?.sessions) ? res.sessions : []) byDay.set(String(p.x).slice(0, 10), num(p.y));
  return eachDay(range).map((date) => ({ date, value: byDay.get(date) ?? 0 }));
}

/** Métrique secondaire : une panne donne une liste vide, sans annuler la section. */
async function fetchMetric(client: UmamiClient, id: string, type: string, b: Bounds): Promise<MetricRow[] | null> {
  try {
    const rows = await client.get<{ x: string | null; y: number }[]>(`/api/websites/${id}/metrics`, { startAt: b.startAt, endAt: b.endAt, type, limit: METRIC_LIMIT });
    return (Array.isArray(rows) ? rows : []).map((r) => ({ label: r.x ?? "", value: num(r.y) }));
  } catch {
    return null;
  }
}

/** « Direct » = visiteurs qu'aucune origine nommée n'explique (libellé vide). */
function withDirect(referrers: MetricRow[], visitors: number): MetricRow[] {
  const directRow = referrers.find((r) => r.label === "" || r.label.toLowerCase() === "(direct)");
  const named = referrers.filter((r) => r.label !== "" && r.label.toLowerCase() !== "(direct)");

  const out: MetricRow[] = [...named];
  if (directRow) {
    out.push({ label: "", value: directRow.value });
  } else if (named.length === 0 && visitors > 0) {
    out.push({ label: "", value: visitors });
  }

  return out.sort((a, b) => b.value - a.value);
}

const FAILURE_MESSAGE = "Umami n'a pas pu être lu pour le moment. Réessayez dans un instant.";

async function load(client: UmamiClient, id: string, period: ResolvedPeriod, timeZone: string, now: number): Promise<UmamiSectionDto> {
  const site = await findSite(client, id);
  if (!site) throw new HttpError(404, "Umami ne connaît pas le site relié : vérifiez le site Umami choisi dans les paramètres.");

  const cur = dayRangeToBounds(period.current, timeZone, now);
  const prevRange = period.compare ? period.previous : null;
  const prev = prevRange ? dayRangeToBounds(prevRange, timeZone, now) : null;

  const [totals, previousTotals, visits, previousVisits, referrers, countries, devices] = await Promise.all([
    fetchTotals(client, site.id, cur),
    prev ? fetchTotals(client, site.id, prev) : Promise.resolve(null),
    fetchDailyVisits(client, site.id, period.current, cur, timeZone),
    prevRange && prev ? fetchDailyVisits(client, site.id, prevRange, prev, timeZone).catch(() => null) : Promise.resolve(null),
    fetchMetric(client, site.id, "referrer", cur),
    fetchMetric(client, site.id, "country", cur),
    fetchMetric(client, site.id, "device", cur),
  ]);

  const visitsSeries: TrendSeries = { id: "umami-visits", label: "Visites", points: visits };
  if (previousVisits) visitsSeries.previous = previousVisits;

  return {
    state: "OK",
    visitors: computeDelta(totals.visitors, previousTotals?.visitors),
    visits: computeDelta(totals.visits, previousTotals?.visits),
    pageviews: computeDelta(totals.pageviews, previousTotals?.pageviews),
    visitsSeries,
    sources: referrers ? withDirect(referrers, totals.visitors) : [],
    sourcesAvailable: referrers !== null,
    countries: countries ?? [],
    devices: devices ?? [],
    fetchedAt: new Date(now).toISOString(),
  };
}

/** Message affichable : celui d'Umami (HttpError, déjà en français et sans secret), sinon un message générique. */
function messageOf(error: unknown): string {
  return error instanceof HttpError && error.message ? error.message : FAILURE_MESSAGE;
}

/**
 * Section « Umami » de l'écran Trafic. Ne lève jamais.
 * `deps.client` : undefined = client partagé du serveur ; null = Umami non configuré (tests).
 */
export async function loadUmamiSection(
  input: { umamiWebsiteId: string | null; period: ResolvedPeriod },
  deps: { client?: UmamiClient | null; timeZone?: string; now?: number } = {},
): Promise<UmamiSectionDto> {
  const id = input.umamiWebsiteId?.trim();
  if (!id) return { state: "NOT_LINKED" };
  try {
    const client = deps.client === undefined ? sharedClient() : deps.client;
    if (!client) return { state: "NOT_CONFIGURED" };
    const { period } = input;
    const timeZone = deps.timeZone ?? serverTimeZone();
    const now = deps.now ?? Date.now();
    const prev = period.compare && period.previous ? `${period.previous.from}_${period.previous.to}` : "-";
    const key = `${id}|${period.current.from}_${period.current.to}|${prev}|${timeZone}`;
    return await cache.get(key, CACHE_MS, () => load(client, id, period, timeZone, now));
  } catch (error) {
    return { state: "UNAVAILABLE", message: messageOf(error) };
  }
}
