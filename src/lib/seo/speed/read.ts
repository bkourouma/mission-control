/**
 * Lecture des mesures PageSpeed pour les écrans : synthèse, historique d'une page, détail d'une mesure, bloc compact de l'accueil.
 * Les lectures groupées évitent le N+1 (un groupement pour trouver la dernière date de chaque page, une lecture des lignes retenues).
 * Aucune clé d'API n'est lue ni renvoyée : seul `keyState` (configurée ou non) sort d'ici.
 */
import { prisma } from "@/lib/db";
import { SPEED_DEVICES, rateVital, type PageSpeedReading, type SpeedDevice, type VitalRating } from "../audit/types-speed";
import { isSpeedSeriesRunning } from "./measure";
import { homeUrl, normalizeSpeedUrl, speedUrlKey } from "./pages";
import { getPagespeedKeyState } from "./pagespeed-client";
import type {
  HomeSpeedCompact,
  ReadingRating,
  SpeedDeviceStats,
  SpeedDistribution,
  SpeedHistory,
  SpeedHistoryPoint,
  SpeedPageRating,
  SpeedSummary,
} from "./read-types";
import { rowToReading } from "./rows";

export const DEFAULT_HISTORY_DAYS = 90;
export const MAX_HISTORY_DAYS = 365;

const WORST: Record<VitalRating, number> = { good: 0, "needs-improvement": 1, poor: 2 };

/**
 * Notes d'une mesure. Note résumée : la pire des notes CrUX disponibles (LCP, INP, CLS) ; sans aucune donnée CrUX, la note
 * de laboratoire (note de performance) ; sinon null. LCP, INP et CLS sont notés d'après CrUX, TBT et la note d'après le laboratoire.
 */
export function rateReading(reading: PageSpeedReading): ReadingRating {
  const crux = reading.crux;
  const lab = reading.lab;
  const lcp = crux?.lcpMs != null ? rateVital("lcp", crux.lcpMs) : null;
  const inp = crux?.inpMs != null ? rateVital("inp", crux.inpMs) : null;
  const cls = crux?.cls != null ? rateVital("cls", crux.cls) : null;
  const tbt = lab?.tbtMs != null ? rateVital("tbt", lab.tbtMs) : null;
  const labScore = lab?.score != null ? rateVital("labScore", lab.score) : null;
  const cruxRatings = [lcp, inp, cls].filter((r): r is VitalRating => r !== null);
  const vitals = { lcp, inp, cls, tbt, labScore };
  if (cruxRatings.length > 0) {
    const worst = cruxRatings.reduce((a, b) => (WORST[b] > WORST[a] ? b : a));
    return { rating: worst, source: "crux", labRating: labScore, vitals };
  }
  if (labScore) return { rating: labScore, source: "lab", labRating: labScore, vitals };
  return { rating: null, source: null, labRating: null, vitals };
}

/** Répartition des pages par note et part de bonnes pages (0..1, sur les pages notées). */
export function summarizeRatings(readings: PageSpeedReading[]): SpeedDeviceStats {
  const distribution: SpeedDistribution = { good: 0, needsImprovement: 0, poor: 0, unknown: 0 };
  const scores: number[] = [];
  for (const reading of readings) {
    const { rating } = rateReading(reading);
    if (rating === "good") distribution.good++;
    else if (rating === "needs-improvement") distribution.needsImprovement++;
    else if (rating === "poor") distribution.poor++;
    else distribution.unknown++;
    if (reading.lab?.score != null) scores.push(reading.lab.score);
  }
  const rated = distribution.good + distribution.needsImprovement + distribution.poor;
  return {
    measuredPages: readings.length,
    averageLabScore: scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10 : null,
    distribution,
    goodShare: rated > 0 ? distribution.good / rated : null,
  };
}

/** Nombre de jours borné à 1..365 (90 par défaut). */
export function clampHistoryDays(days: number | undefined): number {
  if (days === undefined || !Number.isFinite(days)) return DEFAULT_HISTORY_DAYS;
  return Math.min(MAX_HISTORY_DAYS, Math.max(1, Math.floor(days)));
}

/**
 * Dernière ligne de chaque page et appareil pour des sites donnés : un groupement (dernière date) puis une lecture des lignes
 * retenues. La plus récente date l'emporte, même en échec (l'écran montre l'erreur). `urlKeys` limite la lecture à ces pages.
 */
async function readLatestRows(siteIds: string[], opts: { device?: SpeedDevice; urlKeys?: Map<string, Set<string>> }) {
  if (siteIds.length === 0) return [];
  const groups = await prisma.pageSpeedMeasure.groupBy({
    by: ["siteId", "url", "device"],
    where: { siteId: { in: siteIds }, ...(opts.device ? { device: opts.device } : {}) },
    _max: { date: true },
  });
  const wanted = groups.filter((g) => g._max.date && (!opts.urlKeys || opts.urlKeys.get(g.siteId)?.has(speedUrlKey(g.url))));
  if (wanted.length === 0) return [];
  const rows = await prisma.pageSpeedMeasure.findMany({
    where: { OR: wanted.map((g) => ({ siteId: g.siteId, url: g.url, device: g.device, date: g._max.date as string })) },
    select: {
      siteId: true,
      url: true,
      device: true,
      date: true,
      fetchedAt: true,
      cruxLcpMs: true,
      cruxInpMs: true,
      cruxCls: true,
      cruxScope: true,
      labScore: true,
      labLcpMs: true,
      labCls: true,
      labTbtMs: true,
      error: true,
    },
  });
  // Deux URL stockées de même clé (barre finale) : on garde la plus récente.
  const best = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    const k = `${row.siteId}|${speedUrlKey(row.url)}|${row.device}`;
    const prev = best.get(k);
    if (!prev || row.date > prev.date || (row.date === prev.date && row.fetchedAt > prev.fetchedAt)) best.set(k, row);
  }
  return [...best.values()];
}

type LatestRow = Awaited<ReturnType<typeof readLatestRows>>[number];

const toReading = (row: LatestRow): PageSpeedReading => rowToReading({ ...row, device: row.device as SpeedDevice, recommendations: "[]" });

const byUrl = (a: PageSpeedReading, b: PageSpeedReading) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0);

/** Synthèse de vitesse d'un site ; null si le site est inconnu. */
export async function getSpeedSummary(siteId: string): Promise<SpeedSummary | null> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, domain: true, scope: true, scopeValue: true } });
  if (!site) return null;
  const rows = await readLatestRows([siteId], {});
  const homeKey = speedUrlKey(homeUrl(site));
  const readings = rows.map(toReading);
  const isHome = (r: PageSpeedReading) => speedUrlKey(r.url) === homeKey;
  const pick = (device: SpeedDevice) => readings.find((r) => r.device === device && isHome(r)) ?? null;
  const others = readings.filter((r) => !isHome(r)).sort(byUrl);

  const devices = {} as Record<SpeedDevice, SpeedDeviceStats>;
  for (const device of SPEED_DEVICES) devices[device] = summarizeRatings(readings.filter((r) => r.device === device));

  const perPage: SpeedPageRating[] = [...readings]
    .sort((a, b) => Number(isHome(b)) - Number(isHome(a)) || byUrl(a, b) || a.device.localeCompare(b.device))
    .map((reading) => {
      const r = rateReading(reading);
      return {
        url: reading.url,
        device: reading.device,
        isHome: isHome(reading),
        rating: r.rating,
        ratingSource: r.source,
        labRating: r.labRating,
        cruxScope: reading.crux?.scope ?? null,
      };
    });

  const last = rows.reduce<Date | null>((acc, row) => (!acc || row.fetchedAt > acc ? row.fetchedAt : acc), null);
  return {
    siteId,
    overview: { home: { mobile: pick("MOBILE"), desktop: pick("DESKTOP") }, pages: others },
    devices,
    perPage,
    lastMeasuredAt: last ? last.toISOString() : null,
    keyState: getPagespeedKeyState(),
    running: isSpeedSeriesRunning(siteId),
  };
}

const pointOf = (row: SpeedHistoryPoint): SpeedHistoryPoint => ({
  date: row.date,
  labScore: row.labScore,
  labLcpMs: row.labLcpMs,
  labCls: row.labCls,
  labTbtMs: row.labTbtMs,
  cruxLcpMs: row.cruxLcpMs,
  cruxInpMs: row.cruxInpMs,
  cruxCls: row.cruxCls,
  error: row.error,
});

/** Points datés (courbe) d'une URL, par appareil, du plus ancien au plus récent. L'URL doit correspondre exactement à l'URL stockée. */
export async function getSpeedHistory(
  siteId: string,
  url: string,
  opts: { days?: number; device?: SpeedDevice; now?: Date } = {},
): Promise<Partial<SpeedHistory>> {
  const devices: SpeedDevice[] = opts.device ? [opts.device] : [...SPEED_DEVICES];
  const history: Partial<SpeedHistory> = Object.fromEntries(devices.map((d) => [d, []]));
  const normalized = normalizeSpeedUrl(url);
  if (!normalized) return history;
  const since = new Date((opts.now ?? new Date()).getTime() - clampHistoryDays(opts.days) * 86_400_000).toISOString().slice(0, 10);
  const rows = await prisma.pageSpeedMeasure.findMany({
    where: { siteId, url: normalized, device: { in: devices }, date: { gte: since } },
    orderBy: { date: "asc" },
    select: {
      device: true,
      date: true,
      labScore: true,
      labLcpMs: true,
      labCls: true,
      labTbtMs: true,
      cruxLcpMs: true,
      cruxInpMs: true,
      cruxCls: true,
      error: true,
    },
  });
  for (const row of rows) history[row.device as SpeedDevice]?.push(pointOf(row));
  return history;
}

/** Mesure complète (avec recommandations) d'un jour, à défaut la plus récente ; null si aucune. */
export async function getSpeedDetail(siteId: string, url: string, device: SpeedDevice, date?: string): Promise<PageSpeedReading | null> {
  const normalized = normalizeSpeedUrl(url);
  if (!normalized) return null;
  const base = { siteId, url: normalized, device };
  const row =
    (date ? await prisma.pageSpeedMeasure.findFirst({ where: { ...base, date } }) : null) ??
    (await prisma.pageSpeedMeasure.findFirst({ where: base, orderBy: { date: "desc" } }));
  return row ? rowToReading({ ...row, device: row.device as SpeedDevice }) : null;
}

/** Bloc « Vitesse » de plusieurs sites en une seule lecture groupée : accueil sur mobile, null si jamais mesuré. */
export async function getHomeSpeedCompactBatch(siteIds: string[]): Promise<Record<string, HomeSpeedCompact | null>> {
  const ids = [...new Set(siteIds)];
  const out: Record<string, HomeSpeedCompact | null> = Object.fromEntries(ids.map((id) => [id, null]));
  if (ids.length === 0) return out;
  const sites = await prisma.site.findMany({ where: { id: { in: ids } }, select: { id: true, domain: true, scope: true, scopeValue: true } });
  const urlKeys = new Map(sites.map((s) => [s.id, new Set([speedUrlKey(homeUrl(s))])]));
  const rows = await readLatestRows(
    sites.map((s) => s.id),
    { device: "MOBILE", urlKeys },
  );
  for (const row of rows) {
    const reading = toReading(row);
    const r = rateReading(reading);
    out[row.siteId] = {
      siteId: row.siteId,
      date: reading.date,
      lcpMs: reading.crux?.lcpMs ?? null,
      inpMs: reading.crux?.inpMs ?? null,
      cls: reading.crux?.cls ?? null,
      scope: reading.crux?.scope ?? null,
      labScore: reading.lab?.score ?? null,
      rating: r.rating,
      ratingSource: r.source,
      error: reading.error,
    };
  }
  return out;
}

export async function getHomeSpeedCompact(siteId: string): Promise<HomeSpeedCompact | null> {
  return (await getHomeSpeedCompactBatch([siteId]))[siteId] ?? null;
}
