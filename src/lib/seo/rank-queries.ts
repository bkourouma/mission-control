/**
 * Lectures Prisma des écrans Positions (F4) — SERVEUR seulement. Les calculs sont dans `rank-metrics.ts` (purs).
 *
 * Règles de lecture :
 * - jamais de N+1 : un nombre FIXE de requêtes, quel que soit le nombre de mots-clés ou de sites ;
 * - la colonne `results` (gros JSON) n'est JAMAIS lue sauf par `loadCompetitorRanks` (part de voix des vues Paysage et Vue d'ensemble :
 *   une seule requête pour les semaines des périodes affichées) et `loadCompetitorPositions` (une semaine), et seulement si le site
 *   a des concurrents suivis (tous les autres `select` sont explicites et l'excluent) ;
 * - les `loadXView` renvoient toujours une vue valide (vide si besoin) et ne lèvent pas quand le jeu de données est vide ;
 * - estimation (écrans Positions et bloc du tableau de bord) : courbe de taux de clic calibrée du site (`rank-ctr-store.ts`, standard
 *   à défaut) et, pour les mots-clés sans volume, demande d'après les impressions Google de la requête exacte (`GscQueryDay`, 28
 *   derniers jours de données ramenés au mois). Une lecture qui échoue retombe sur la courbe standard / aucune demande : l'écran ne
 *   tombe jamais pour cela. `loadRankDataset` seul ne lit ni l'une ni l'autre (rapports, générateurs d'actions : chiffres inchangés).
 */
import { isWeakCheck, measureCheck, isFullDepth } from "@/lib/seo/rank-measure";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { COUNTRY_LOCATION_CODES, createPrismaSpendLedger, getSpendStatus, languageCodeFor, locationCodeForCountry } from "@/lib/dataforseo";
import { resolvePeriod, shiftDays, todayIso } from "@/lib/seo/period";
import { ageInDays, isStaleAge, toIso } from "@/lib/seo/rank-metrics-freshness";
import { standardCurvePoints, ctrFromCurve } from "@/lib/seo/rank-ctr";
import { curveForRankDevice } from "@/lib/seo/rank-ctr-calibration";
import { loadCtrCurves, loadStoredCtrCurves } from "@/lib/seo/rank-ctr-store";
import { cleanVolume, monthlyDemandFromImpressions, weeklySeries, DEMAND_WINDOW_DAYS } from "@/lib/seo/rank-metrics-core";
import { normalizeQuery } from "@/lib/seo/rank-keywords-import";
import { buildCannibalizationView, buildLandscapeView, buildOverviewView, buildPagesView, buildSerpFeaturesView, shareOfVoiceWeeks, viewWeek } from "@/lib/seo/rank-metrics";
import { bestRanksByDomain } from "@/lib/seo/rank-share-of-voice";
import type {
  CannibalizationView,
  CompetitorRanks,
  LandscapeView,
  OverviewView,
  PagesView,
  ProposedKeyword,
  RankBanner,
  RankContext,
  RankDataset,
  RankDeviceFreshness,
  RankEmptyKind,
  RankKeyword,
  RankKeywordMetric,
  RankCtrCurve,
  RankLocationOption,
  RankPoint,
  SerpFeaturesView,
  SiteRankBlockData,
} from "@/lib/seo/rank-metrics-types";
import { parseRankSettingsInput } from "@/lib/seo/rank-settings";
import { countryLabelFor } from "@/lib/seo/keyword-location";
import { ownPlaceLabel, sitePlaceName, type SitePlaceInput } from "@/lib/seo/rank-keyword-place";
import {
  UNKNOWN_LOCATION_CODE,
  isKeywordIntent,
  isRankCheckStatus,
  isRankConfirmStatus,
  otherDeviceOf,
  parseRankResults,
  parseFeatureHolders,
  parseOwnUrls,
  parseSerpFeatures,
  parseTags,
  type IsoDay,
  type RankDevice,
} from "@/lib/seo/rank-types";

type SearchInput = URLSearchParams | Record<string, string | string[] | undefined>;

const TIME_ZONE = "Europe/Paris";
/** Fenêtre minimale avant la dernière semaine (variations 7/30/90 jours : 90 jours plus une semaine de marge). */
const VARIATION_LOOKBACK_DAYS = 98;
/** Semaines lues pour le bloc du tableau de bord, et points de sa courbe. */
const BLOCK_WEEKS = 14;
const BLOCK_SPARKLINE_WEEKS = 12;

/** Noms français des pays dont le code de lieu est connu (libellés des lieux sans `locationLabel`). */
const COUNTRY_NAMES_FR: Record<string, string> = {
  ci: "Côte d'Ivoire",
  fr: "France",
  sn: "Sénégal",
  ma: "Maroc",
  tn: "Tunisie",
  dz: "Algérie",
  cm: "Cameroun",
  be: "Belgique",
  ch: "Suisse",
  ca: "Canada",
  us: "États-Unis",
  gb: "Royaume-Uni",
  de: "Allemagne",
  es: "Espagne",
  it: "Italie",
};

/** Libellé d'un lieu sans libellé enregistré. */
export function locationLabelFor(code: number): string {
  if (code === UNKNOWN_LOCATION_CODE) return "Lieu inconnu (historique)";
  const iso = Object.entries(COUNTRY_LOCATION_CODES).find(([, c]) => c === code)?.[0];
  return (iso && COUNTRY_NAMES_FR[iso]) || `Lieu ${code}`;
}

function normalizeDomain(domain: string): string {
  return domain.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, "").replace(/^www\./, "").replace(/[/?#].*$/, "");
}

const siteLocationOf = (country: string): number => locationCodeForCountry(country) ?? UNKNOWN_LOCATION_CODE;

/** Lieu du site pour dire le lieu PROPRE des mots-clés (même calcul que la liste des mots-clés, `site-keywords.ts`). */
const sitePlaceOf = (country: string): SitePlaceInput => ({ country, countryLabel: countryLabelFor(country), locationCode: locationCodeForCountry(country) ?? null });

function toKeyword(
  row: { id: string; query: string; tags: string; page: string | null; locationCode: number | null; locationLabel?: string | null; languageCode: string | null; source: string },
  siteLocation: number,
  siteLanguage: string,
  sitePlace?: SitePlaceInput,
): RankKeyword {
  const place = sitePlace ? ownPlaceLabel({ locationCode: row.locationCode, locationLabel: row.locationLabel ?? null }, sitePlace) : null;
  return {
    id: row.id,
    query: row.query,
    tags: parseTags(row.tags),
    targetPage: row.page && row.page.trim() ? row.page.trim() : null,
    locationCode: row.locationCode ?? siteLocation,
    languageCode: row.languageCode ?? siteLanguage,
    source: row.source,
    ...(place ? { place } : {}),
  };
}

const pickDevice = (a: RankDevice | null): RankDevice => a ?? "mobile";

// ─────────────────────────────────────────────────────────────
// Contexte
// ─────────────────────────────────────────────────────────────

/** Charge le site, résout les réglages (appareil, lieu, période, étiquettes), l'état des écrans vides. null si le site n'existe pas. */
export async function loadRankContext(siteId: string, search: SearchInput, now: Date = new Date()): Promise<RankContext | null> {
  const site = await prisma.site.findUnique({
    where: { id: siteId },
    include: { competitors: { orderBy: [{ createdAt: "asc" }, { domain: "asc" }] } },
  });
  if (!site) return null;
  const input = parseRankSettingsInput(search);
  const siteLocation = siteLocationOf(site.country);
  const siteLanguage = languageCodeFor(site.language);

  const [trackedRows, groups, spend] = await Promise.all([
    prisma.seoKeyword.findMany({
      where: { seoSiteId: site.id, status: "TRACKED" },
      select: { tags: true, locationCode: true, locationLabel: true },
    }),
    prisma.seoRankCheck.groupBy({
      by: ["device", "locationCode"],
      where: { siteId: site.id, status: { not: "ERREUR" } },
      _count: { _all: true },
      _max: { weekStart: true, checkedAt: true },
      _min: { weekStart: true },
    }),
    getSpendStatus({ ledger: createPrismaSpendLedger(), now: () => now }),
  ]);

  // Données par appareil / lieu.
  let totalChecks = 0;
  let latestWeekAny: IsoDay | null = null;
  let earliestWeek: IsoDay | null = null;
  const countByLocation = new Map<number, number>();
  const latestByDevice: Record<RankDevice, IsoDay | null> = { mobile: null, desktop: null };
  const devicesWithData = new Set<RankDevice>();
  /** Dernier relevé (date réelle) par appareil, au lieu choisi seulement. */
  const latestCheckedByDevice: Record<RankDevice, Date | null> = { mobile: null, desktop: null };
  for (const g of groups) {
    const device: RankDevice = g.device === "desktop" ? "desktop" : "mobile";
    const count = g._count._all;
    totalChecks += count;
    countByLocation.set(g.locationCode, (countByLocation.get(g.locationCode) ?? 0) + count);
    devicesWithData.add(device);
    const max = g._max.weekStart;
    const min = g._min.weekStart;
    if (max && (latestWeekAny === null || max > latestWeekAny)) latestWeekAny = max;
    if (max && (latestByDevice[device] === null || max > (latestByDevice[device] ?? ""))) latestByDevice[device] = max;
    if (min && (earliestWeek === null || min < earliestWeek)) earliestWeek = min;
  }

  // Appareil par défaut : celui du relevé le plus récent ; égalité ou aucun relevé : mobile.
  let defaultDevice: RankDevice | null = null;
  if (latestByDevice.mobile && latestByDevice.desktop) {
    defaultDevice = latestByDevice.desktop > latestByDevice.mobile ? "desktop" : "mobile";
  } else if (latestByDevice.desktop) defaultDevice = "desktop";
  const device = input.device ?? pickDevice(defaultDevice);

  // Lieu par défaut : celui du pays du site s'il a des relevés (ou si aucun relevé n'existe), sinon le lieu le plus relevé.
  let defaultLocation = siteLocation;
  if (totalChecks > 0 && !countByLocation.has(siteLocation)) {
    defaultLocation = [...countByLocation.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
  }
  const locationCode = input.locationCode ?? defaultLocation;

  const period = resolvePeriod({
    key: input.period.key,
    compare: input.period.compare,
    today: todayIso(now, TIME_ZONE),
    earliest: earliestWeek ?? undefined,
  });

  // Options de la barre de réglages.
  const labels = new Map<number, string>();
  const tagSet = new Set<string>();
  const codes = new Set<number>([siteLocation, defaultLocation, locationCode, ...countByLocation.keys()]);
  let keywordsForSettings = 0;
  for (const row of trackedRows) {
    const code = row.locationCode ?? siteLocation;
    codes.add(code);
    if (row.locationLabel && !labels.has(code)) labels.set(code, row.locationLabel);
    const tags = parseTags(row.tags);
    for (const t of tags) tagSet.add(t);
    if (code === locationCode && (input.tags.length === 0 || tags.some((t) => input.tags.includes(t)))) keywordsForSettings++;
  }
  const locations: RankLocationOption[] = [...codes]
    .map((code) => ({ code, label: labels.get(code) ?? locationLabelFor(code) }))
    .sort((a, b) => (a.code === UNKNOWN_LOCATION_CODE ? 1 : b.code === UNKNOWN_LOCATION_CODE ? -1 : a.label.localeCompare(b.label, "fr") || a.code - b.code));

  const dataForSettings = groups.some((g) => g.device === device && g.locationCode === locationCode);

  // Écran vide.
  let empty: RankEmptyKind | null = null;
  if (trackedRows.length === 0) empty = "no-keywords";
  else if (totalChecks === 0) empty = !spend.configured ? "not-configured" : spend.paused ? "cap-reached" : "first-check-pending";
  else if (!dataForSettings || keywordsForSettings === 0) empty = "no-data-for-settings";

  // Fraîcheur : dernier relevé réel de chaque appareil, au lieu choisi.
  for (const g of groups) {
    if (g.locationCode !== locationCode) continue;
    const d: RankDevice = g.device === "desktop" ? "desktop" : "mobile";
    const at = g._max.checkedAt;
    if (at && (latestCheckedByDevice[d] === null || at > (latestCheckedByDevice[d] as Date))) latestCheckedByDevice[d] = at;
  }
  const deviceFreshness = (d: RankDevice): RankDeviceFreshness => {
    const iso = toIso(latestCheckedByDevice[d]);
    return { latestCheckedAt: iso, ageDays: ageInDays(iso, now) };
  };
  const byDevice: Record<RankDevice, RankDeviceFreshness> = { mobile: deviceFreshness("mobile"), desktop: deviceFreshness("desktop") };
  const shown = byDevice[device];
  const staleSeries = shown.latestCheckedAt !== null && isStaleAge(shown.ageDays);

  const banners: RankBanner[] = [];
  if (staleSeries) banners.push("stale-data");
  if (spend.paused) banners.push("cap-reached");
  if (!spend.configured) banners.push("not-configured");
  if (site.archivedAt) banners.push("archived");

  return {
    site: {
      id: site.id,
      name: site.name,
      domain: site.domain,
      country: site.country,
      language: siteLanguage,
      archived: site.archivedAt !== null,
      competitors: site.competitors.map((c) => ({ domain: normalizeDomain(c.domain), name: c.name })),
      placeName: sitePlaceName(sitePlaceOf(site.country)),
    },
    settings: { device, locationCode, period, tags: input.tags },
    options: {
      devices: ["mobile", "desktop"],
      devicesWithData: (["mobile", "desktop"] as const).filter((d) => devicesWithData.has(d)),
      locations,
      tags: [...tagSet].sort((a, b) => a.localeCompare(b, "fr")),
    },
    spend: { month: spend.month, spentUsd: spend.spentUsd, capUsd: spend.capUsd, remainingUsd: spend.remainingUsd, paused: spend.paused, configured: spend.configured },
    trackedKeywords: trackedRows.length,
    latestWeekAny,
    empty,
    banners,
    asOf: now.toISOString(),
    freshness: { device, latestCheckedAt: shown.latestCheckedAt, ageDays: shown.ageDays, stale: staleSeries, byDevice },
  };
}

// ─────────────────────────────────────────────────────────────
// Jeu de données
// ─────────────────────────────────────────────────────────────

/** Champs de lecture d'un relevé, seulement quand ils s'écartent du cas sûr. */
function reading(
  c: { position: number | null; status: string; confirmStatus: string; checkedAt: Date; depthRead: number | null },
  now: Date,
): Pick<RankPoint, "measure" | "weak" | "depthRead"> {
  return {
    ...(measureCheck(c) === "unknown" ? { measure: "unknown" as const } : {}),
    ...(isWeakCheck(c, now) ? { weak: true } : {}),
    ...(c.depthRead === null ? {} : { depthRead: c.depthRead }),
  };
}

const metricKey = (query: string, languageCode: string): string => `${query}\u0000${languageCode}`;

/**
 * Lit le jeu de données d'un écran : mots-clés TRACKED du site (lieu et étiquettes des réglages), relevés de l'appareil et du lieu
 * choisis SANS la colonne `results`, métriques. Fenêtre des relevés : de min(début de la période précédente ou courante, dernière
 * semaine − 98 jours) jusqu'à aujourd'hui. Trois requêtes, quel que soit le nombre de mots-clés.
 */
export async function loadRankDataset(ctx: RankContext): Promise<RankDataset> {
  const { settings, site } = ctx;
  const siteLocation = siteLocationOf(site.country);
  const rows = await prisma.seoKeyword.findMany({
    where: { seoSiteId: site.id, status: "TRACKED" },
    select: { id: true, query: true, tags: true, page: true, locationCode: true, locationLabel: true, languageCode: true, source: true },
    orderBy: [{ query: "asc" }, { placeKey: "asc" }, { id: "asc" }],
  });
  const wanted = settings.tags;
  const sitePlace = sitePlaceOf(site.country);
  const keywords = rows
    .map((r) => toKeyword(r, siteLocation, site.language, sitePlace))
    .filter((k) => k.locationCode === settings.locationCode && (wanted.length === 0 || k.tags.some((t) => wanted.includes(t))));
  const ids = new Set(keywords.map((k) => k.id));

  const periodStart = (settings.period.previous ?? settings.period.current).from;
  const lastWeek = ctx.latestWeekAny ?? settings.period.current.to;
  const from = [periodStart, shiftDays(lastWeek, -VARIATION_LOOKBACK_DAYS)].sort()[0];

  const [checks, metricRows] = await Promise.all([
    keywords.length === 0
      ? Promise.resolve([])
      : prisma.seoRankCheck.findMany({
          where: { siteId: site.id, status: { not: "ERREUR" }, device: { in: ["mobile", "desktop"] }, locationCode: settings.locationCode, weekStart: { gte: from } },
          select: { keywordId: true, device: true, weekStart: true, checkedAt: true, position: true, url: true, features: true, ownFeatures: true, featureHolders: true, ownUrls: true, status: true, confirmStatus: true, depthRead: true },
          orderBy: [{ weekStart: "asc" }, { keywordId: "asc" }],
        }),
    keywords.length === 0
      ? Promise.resolve([])
      : prisma.seoKeywordMetric.findMany({
          where: { locationCode: settings.locationCode, query: { in: [...new Set(keywords.map((k) => k.query))] } },
          select: { query: true, languageCode: true, volume: true, difficulty: true, intent: true, cpc: true },
        }),
  ]);

  const asOfDate = ctx.asOf ? new Date(ctx.asOf) : new Date();
  const points: RankPoint[] = [];
  const otherPoints: RankPoint[] = [];
  const weeks = new Set<IsoDay>();
  for (const c of checks) {
    if (!ids.has(c.keywordId)) continue;
    const shownDevice = c.device === settings.device;
    if (shownDevice) weeks.add(c.weekStart);
    (shownDevice ? points : otherPoints).push({
      keywordId: c.keywordId,
      weekStart: c.weekStart,
      position: c.position,
      url: c.url,
      checkedAt: toIso(c.checkedAt),
      features: c.features === "[]" ? [] : parseSerpFeatures(c.features),
      ownFeatures: c.ownFeatures === "[]" ? [] : parseSerpFeatures(c.ownFeatures),
      featureHolders: c.featureHolders === "{}" ? {} : parseFeatureHolders(c.featureHolders),
      ...(c.ownUrls && c.ownUrls !== "[]" ? { ownUrls: parseOwnUrls(c.ownUrls) } : {}),
      status: isRankCheckStatus(c.status) ? c.status : "OK",
      confirmStatus: isRankConfirmStatus(c.confirmStatus) ? c.confirmStatus : "NONE",
      ...reading(c, asOfDate),
    });
  }

  const metricByKey = new Map(metricRows.map((m) => [metricKey(m.query, m.languageCode), m]));
  const metrics: Record<string, RankKeywordMetric> = {};
  for (const k of keywords) {
    const m = metricByKey.get(metricKey(k.query, k.languageCode));
    if (!m) continue;
    metrics[k.id] = {
      volume: m.volume,
      difficulty: m.difficulty,
      intent: isKeywordIntent(m.intent) ? m.intent : null,
      cpc: m.cpc,
    };
  }

  const sortedWeeks = [...weeks].sort();
  return {
    site,
    settings,
    keywords,
    points,
    metrics,
    weeks: sortedWeeks,
    latestWeek: sortedWeeks.length > 0 ? sortedWeeks[sortedWeeks.length - 1] : null,
    asOf: ctx.asOf ?? new Date().toISOString(),
    otherDevice: { device: otherDeviceOf(settings.device), points: otherPoints },
  };
}

// ─────────────────────────────────────────────────────────────
// Estimation : courbe de taux de clic et demande d'après les impressions
// ─────────────────────────────────────────────────────────────

const STANDARD_CURVE: RankCtrCurve = { source: "standard", device: null, sampleImpressions: 0, computedAt: null, points: standardCurvePoints() };

/**
 * Impressions Google des 28 derniers jours DE DONNÉES de chaque site (`GscQueryDay`, requête exacte), ramenées au mois. UNE requête
 * quel que soit le nombre de sites : la fenêtre se compte depuis le dernier jour importé de chaque site. Clé : site, puis requête
 * normalisée (minuscules, espaces repliés). Requêtes sans impression : absentes.
 */
export async function loadImpressionDemand(siteIds: readonly string[], queries: readonly string[]): Promise<Map<string, Map<string, number>>> {
  const out = new Map<string, Map<string, number>>();
  const sites = [...new Set(siteIds)];
  const wanted = [...new Set(queries.map(normalizeQuery).filter(Boolean))];
  if (sites.length === 0 || wanted.length === 0) return out;
  const siteList = Prisma.join(sites);
  const rows = await prisma.$queryRaw<Array<{ s: string; q: string; i: unknown }>>`
    SELECT g."siteId" AS s, g."query" AS q, SUM(g."impressions") AS i
    FROM "GscQueryDay" g
    JOIN (SELECT "siteId", MAX("date") AS mx FROM "GscQueryDay" WHERE "siteId" IN (${siteList}) GROUP BY "siteId") m ON m."siteId" = g."siteId"
    WHERE g."siteId" IN (${siteList}) AND g."query" IN (${Prisma.join(wanted)})
      AND g."date" > date(m.mx, ${`-${DEMAND_WINDOW_DAYS} days`}) AND g."date" <= m.mx
    GROUP BY g."siteId", g."query"`;
  // Impressions cumulées par requête normalisée (deux écritures d'une même requête s'additionnent), puis ramenées au mois.
  const impressionsBySite = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const impressions = Number(r.i ?? 0);
    if (!(impressions > 0)) continue;
    const bySite = impressionsBySite.get(r.s) ?? new Map<string, number>();
    const key = normalizeQuery(r.q);
    bySite.set(key, (bySite.get(key) ?? 0) + impressions);
    impressionsBySite.set(r.s, bySite);
  }
  for (const [site, byQuery] of impressionsBySite) {
    out.set(site, new Map([...byQuery].map(([query, impressions]) => [query, monthlyDemandFromImpressions(impressions)])));
  }
  return out;
}

/** Demande d'après les impressions des mots-clés SANS volume connu (clé = id de mot-clé). Erreur de lecture : undefined (non calculée). */
async function demandForKeywords(siteId: string, keywords: readonly RankKeyword[], volumeOf: (id: string) => number | null): Promise<Record<string, number> | undefined> {
  const missing = keywords.filter((k) => volumeOf(k.id) === null);
  if (missing.length === 0) return {};
  try {
    const bySite = (await loadImpressionDemand([siteId], missing.map((k) => k.query))).get(siteId);
    const out: Record<string, number> = {};
    for (const k of missing) {
      const d = bySite?.get(normalizeQuery(k.query));
      if (d !== undefined && d > 0) out[k.id] = d;
    }
    return out;
  } catch {
    return undefined;
  }
}

/** Courbe à utiliser pour la série affichée (appareil des réglages) ; standard si aucune courbe calibrée. Ne lève jamais. */
async function ctrCurveFor(ctx: RankContext, now: Date, readOnly = false): Promise<RankCtrCurve> {
  // `readOnly` (outils de LECTURE du chat) : courbes ENREGISTRÉES seulement, jamais de recalcul ni d'écriture (`loadCtrCurves` recalcule si > 7 jours).
  const curves = readOnly ? ((await loadStoredCtrCurves([ctx.site.id])).get(ctx.site.id) ?? null) : await loadCtrCurves(ctx.site.id, now);
  const chosen = curveForRankDevice(curves, ctx.settings.device);
  if (!chosen) return STANDARD_CURVE;
  return { source: "calibrated", device: chosen.device, sampleImpressions: chosen.sampleImpressions, computedAt: chosen.computedAt, points: chosen.points };
}

/**
 * Jeu de données des écrans Positions : `loadRankDataset` + courbe de taux de clic du site + demande d'après les impressions des
 * mots-clés sans volume. Jamais d'échec à cause de l'estimation (repli : courbe standard, aucune demande).
 */
export async function loadEstimatedRankDataset(ctx: RankContext, options: { readOnly?: boolean } = {}): Promise<RankDataset> {
  const ds = await loadRankDataset(ctx);
  const now = ctx.asOf ? new Date(ctx.asOf) : new Date();
  const volumeOf = (id: string) => cleanVolume(ds.metrics[id]?.volume);
  const [ctrCurve, demand] = await Promise.all([ctrCurveFor(ctx, now, options.readOnly === true), demandForKeywords(ctx.site.id, ds.keywords, volumeOf)]);
  return { ...ds, ctrCurve, ...(demand !== undefined ? { demand } : {}) };
}

/**
 * Meilleure position de chaque concurrent suivi, par mot-clé, pour UNE semaine (rang du premier résultat dont le domaine est le
 * concurrent ou l'un de ses sous-domaines ; null = absent du top 100 relevé). Seule lecture de `results`. Sans concurrent
 * suivi (ou sans semaine) : aucune lecture. Clé = id de mot-clé ; tous les domaines concurrents figurent dans chaque entrée.
 */
export async function loadCompetitorPositions(ctx: RankContext, keywordIds: string[], week: IsoDay | null): Promise<Map<string, Record<string, number | null>>> {
  const out = new Map<string, Record<string, number | null>>();
  const domains = ctx.site.competitors.map((c) => c.domain);
  if (domains.length === 0 || week === null || keywordIds.length === 0) return out;
  const wanted = new Set(keywordIds);
  const rows = await prisma.seoRankCheck.findMany({
    where: { siteId: ctx.site.id, status: { not: "ERREUR" }, device: ctx.settings.device, locationCode: ctx.settings.locationCode, weekStart: week },
    select: { keywordId: true, results: true },
  });
  for (const row of rows) {
    if (!wanted.has(row.keywordId)) continue;
    out.set(row.keywordId, bestRanksByDomain(parseRankResults(row.results), domains));
  }
  return out;
}

/**
 * Positions des concurrents suivis (meilleur rang, sous-domaines compris) pour chaque relevé des semaines données : base de la part de
 * voix, semaine par semaine. UNE requête, limitée au site, à l'appareil et au lieu des réglages et aux colonnes `keywordId, weekStart,
 * results` (la position du site vient du jeu de données). Sans concurrent suivi ou sans semaine : aucune lecture. Un relevé sans
 * concurrent dans `results` renvoie quand même une entrée (tous à null ; `hasResults` dit si `results` est vide) ; un relevé absent n'en renvoie pas (= 0 clic pour chacun).
 */
export async function loadCompetitorRanks(ctx: RankContext, keywordIds: readonly string[], weeks: readonly IsoDay[]): Promise<CompetitorRanks[]> {
  const domains = ctx.site.competitors.map((c) => c.domain);
  if (domains.length === 0 || weeks.length === 0 || keywordIds.length === 0) return [];
  const wanted = new Set(keywordIds);
  const rows = await prisma.seoRankCheck.findMany({
    where: { siteId: ctx.site.id, status: { not: "ERREUR" }, device: ctx.settings.device, locationCode: ctx.settings.locationCode, weekStart: { in: [...weeks] } },
    select: { keywordId: true, weekStart: true, results: true, depthRead: true },
  });
  const out: CompetitorRanks[] = [];
  for (const row of rows) {
    if (!wanted.has(row.keywordId)) continue;
    const results = parseRankResults(row.results);
    out.push({ keywordId: row.keywordId, weekStart: row.weekStart, ranks: bestRanksByDomain(results, domains), hasResults: results.length > 0, ...(isFullDepth(row.depthRead) ? {} : { depthRead: row.depthRead }) });
  }
  return out;
}

/** Positions des concurrents d'une semaine, extraites de `loadCompetitorRanks` (même forme que `loadCompetitorPositions`). */
function positionsOfWeek(ranks: readonly CompetitorRanks[], week: IsoDay | null): Map<string, Record<string, number | null>> {
  const out = new Map<string, Record<string, number | null>>();
  if (week === null) return out;
  for (const r of ranks) if (r.weekStart === week) out.set(r.keywordId, r.ranks);
  return out;
}

// ─────────────────────────────────────────────────────────────
// Vues
// ─────────────────────────────────────────────────────────────

/** Charge les positions moyennes Google Search Console (28 derniers jours) pour une liste de requêtes (en 1 seule requête groupée). */
export async function loadGscPositionsForQueries(
  siteId: string,
  queries: readonly string[],
  sinceDate: string = shiftDays(todayIso(new Date(), TIME_ZONE), -28),
): Promise<Map<string, { position: number; clicks: number }>> {
  const normalized = [...new Set(queries.map((q) => q.trim().toLowerCase()).filter(Boolean))];
  const out = new Map<string, { position: number; clicks: number }>();
  if (normalized.length === 0) return out;
  const rows = await prisma.gscQueryDay.groupBy({
    by: ["query"],
    where: { siteId, date: { gte: sinceDate }, query: { in: normalized } },
    _sum: { positionSum: true, impressions: true, clicks: true },
  });
  for (const r of rows) {
    const impressions = r._sum.impressions ?? 0;
    const positionSum = r._sum.positionSum ?? 0;
    if (impressions <= 0) continue;
    out.set(r.query.trim().toLowerCase(), {
      position: Math.round((positionSum / impressions) * 10) / 10,
      clicks: r._sum.clicks ?? 0,
    });
  }
  return out;
}

export async function loadLandscapeView(ctx: RankContext): Promise<LandscapeView> {
  const ds = await loadEstimatedRankDataset(ctx);
  const ranks = await loadCompetitorRanks(ctx, ds.keywords.map((k) => k.id), shareOfVoiceWeeks(ds));
  const view = buildLandscapeView(ds, ranks);
  if (view.bestKeywords.length > 0) {
    const gscByQuery = await loadGscPositionsForQueries(
      ctx.site.id,
      view.bestKeywords.map((k) => k.query),
    );
    view.bestKeywords = view.bestKeywords.map((k) => {
      const gsc = gscByQuery.get(k.query.trim().toLowerCase());
      return gsc ? { ...k, gscPosition: gsc.position, gscClicks: gsc.clicks } : k;
    });
  }
  return view;
}

export async function loadOverviewView(ctx: RankContext): Promise<OverviewView> {
  const ds = await loadEstimatedRankDataset(ctx);
  const [ranks, proposals] = await Promise.all([
    loadCompetitorRanks(ctx, ds.keywords.map((k) => k.id), shareOfVoiceWeeks(ds)),
    prisma.seoKeyword.findMany({
      where: { seoSiteId: ctx.site.id, status: "PROPOSED" },
      select: { id: true, query: true, reason: true, page: true, locationCode: true, locationLabel: true },
      orderBy: [{ createdAt: "desc" }, { query: "asc" }, { placeKey: "asc" }, { id: "asc" }],
    }),
  ]);
  const sitePlace = sitePlaceOf(ctx.site.country);
  const proposed: ProposedKeyword[] = proposals.map((p) => {
    const place = ownPlaceLabel(p, sitePlace);
    return { id: p.id, query: p.query, ...(place ? { place } : {}), reason: p.reason, page: p.page };
  });
  // La table des mots-clés montre les positions des concurrents de la dernière semaine : extraites de la même lecture.
  return buildOverviewView(ds, positionsOfWeek(ranks, viewWeek(ds)), { proposals: proposed }, ranks);
}

export async function loadPagesView(ctx: RankContext): Promise<PagesView> {
  return buildPagesView(await loadEstimatedRankDataset(ctx));
}

export async function loadCannibalizationView(ctx: RankContext): Promise<CannibalizationView> {
  return buildCannibalizationView(await loadEstimatedRankDataset(ctx));
}

export async function loadSerpFeaturesView(ctx: RankContext): Promise<SerpFeaturesView> {
  return buildSerpFeaturesView(await loadRankDataset(ctx));
}

// ─────────────────────────────────────────────────────────────
// Bloc du tableau de bord
// ─────────────────────────────────────────────────────────────

function emptyBlock(siteId: string, trackedKeywords: number, hasData: boolean): SiteRankBlockData {
  return {
    siteId,
    hasData,
    trackedKeywords,
    lastWeek: null,
    visibilityPct: null,
    previousVisibilityPct: null,
    averagePosition: null,
    observedAveragePosition: null,
    unrankedCount: 0,
    previousAveragePosition: null,
    estimatedTraffic: null,
    checkedKeywords: 0,
    top3: 0,
    top10: 0,
    sparkline: [],
    device: null,
  };
}

/**
 * Bloc « Visibilité et positions » pour plusieurs sites (clé = Site.id), en cinq requêtes quel que soit le nombre de sites :
 * sites, mots-clés suivis, dernière semaine de relevé par site, relevés des 14 dernières semaines (sans `results`), métriques.
 * Un site sans mot-clé suivi figure dans le résultat avec `hasData: false`. Appareil : celui du relevé le plus récent (égalité :
 * mobile) ; lieu : celui du pays du site s'il a des relevés, sinon le plus fréquent.
 * Les 14 semaines se comptent à partir de la dernière semaine de chaque site (un site sans relevé récent garde son dernier état).
 * Estimation comme les écrans Positions : courbe calibrée ENREGISTRÉE de chaque site (une lecture groupée, sans recalcul ici) et
 * demande d'après les impressions pour les mots-clés sans volume (une lecture groupée, seulement s'il y en a). Erreur : repli standard.
 */
export async function loadSiteRankBlocks(siteIds: string[], now: Date = new Date()): Promise<Map<string, SiteRankBlockData>> {
  // `now` ne sert qu'à l'âge des vérifications : la fenêtre se compte depuis la dernière semaine de chaque site.
  const out = new Map<string, SiteRankBlockData>();
  const ids = [...new Set(siteIds)];
  if (ids.length === 0) return out;

  const [sites, keywordRows, lastWeeks] = await Promise.all([
    prisma.site.findMany({ where: { id: { in: ids } }, select: { id: true, country: true, language: true } }),
    prisma.seoKeyword.findMany({
      where: { seoSiteId: { in: ids }, status: "TRACKED" },
      select: { id: true, seoSiteId: true, query: true, tags: true, page: true, locationCode: true, languageCode: true, source: true },
    }),
    prisma.seoRankCheck.groupBy({ by: ["siteId"], where: { siteId: { in: ids }, status: { not: "ERREUR" } }, _max: { weekStart: true } }),
  ]);
  const siteById = new Map(sites.map((s) => [s.id, s]));
  // Les relevés orphelins (siteId nul, site supprimé) ne sont jamais comptés pour un site.
  const lastWeekBySite = new Map(lastWeeks.flatMap((g) => (g.siteId ? [[g.siteId, g._max.weekStart] as const] : [])));

  const startBySite = new Map<string, IsoDay>();
  for (const [siteId, last] of lastWeekBySite) if (last) startBySite.set(siteId, shiftDays(last, -7 * (BLOCK_WEEKS - 1)));
  const globalStart = [...startBySite.values()].sort()[0];

  const [checks, metricRows] = await Promise.all([
    globalStart === undefined
      ? Promise.resolve([])
      : prisma.seoRankCheck.findMany({
          where: { siteId: { in: [...startBySite.keys()] }, status: { not: "ERREUR" }, weekStart: { gte: globalStart } },
          select: { siteId: true, keywordId: true, device: true, locationCode: true, weekStart: true, position: true, status: true, confirmStatus: true, checkedAt: true, depthRead: true },
        }),
    keywordRows.length === 0
      ? Promise.resolve([])
      : prisma.seoKeywordMetric.findMany({
          where: { query: { in: [...new Set(keywordRows.map((k) => k.query))] } },
          select: { query: true, locationCode: true, languageCode: true, volume: true },
        }),
  ]);

  const volumeByKey = new Map(metricRows.map((m) => [`${m.query}\u0000${m.locationCode}\u0000${m.languageCode}`, m.volume]));
  const volumeOfRow = (row: { query: string; locationCode: number; languageCode: string }): number | null => {
    const v = volumeByKey.get(`${row.query}\u0000${row.locationCode}\u0000${row.languageCode}`);
    return typeof v === "number" ? v : null;
  };
  const keywordsBySite = new Map<string, RankKeyword[]>();
  for (const row of keywordRows) {
    const site = row.seoSiteId ? siteById.get(row.seoSiteId) : undefined;
    if (!site || !row.seoSiteId) continue;
    const list = keywordsBySite.get(row.seoSiteId) ?? [];
    list.push(toKeyword(row, siteLocationOf(site.country), languageCodeFor(site.language)));
    keywordsBySite.set(row.seoSiteId, list);
  }
  // Estimation : courbes enregistrées et demande d'après les impressions (mots-clés sans volume seulement).
  const withoutVolume = [...keywordsBySite.values()].flat().filter((k) => cleanVolume(volumeOfRow(k)) === null);
  const [curvesBySite, demandBySite] = await Promise.all([
    loadStoredCtrCurves([...keywordsBySite.keys()]),
    withoutVolume.length === 0
      ? Promise.resolve(new Map<string, Map<string, number>>())
      : loadImpressionDemand([...keywordsBySite.keys()], withoutVolume.map((k) => k.query)).catch(() => new Map<string, Map<string, number>>()),
  ]);

  const checksBySite = new Map<string, typeof checks>();
  for (const c of checks) {
    if (!c.siteId) continue;
    const list = checksBySite.get(c.siteId) ?? [];
    list.push(c);
    checksBySite.set(c.siteId, list);
  }

  for (const siteId of ids) {
    const site = siteById.get(siteId);
    const keywords = keywordsBySite.get(siteId) ?? [];
    const lastAny = lastWeekBySite.get(siteId) ?? null;
    if (!site || keywords.length === 0) {
      out.set(siteId, emptyBlock(siteId, keywords.length, false));
      continue;
    }
    const block = emptyBlock(siteId, keywords.length, lastAny !== null);
    out.set(siteId, block);
    const start = startBySite.get(siteId);
    if (!start) continue;

    const byId = new Map(keywords.map((k) => [k.id, k]));
    const rows = (checksBySite.get(siteId) ?? []).filter((c) => c.weekStart >= start && byId.has(c.keywordId));
    if (rows.length === 0) continue;

    // Appareil du relevé le plus récent ; égalité : mobile.
    let latest = "";
    const devicesAtLatest = new Set<string>();
    for (const r of rows) {
      if (r.weekStart > latest) {
        latest = r.weekStart;
        devicesAtLatest.clear();
      }
      if (r.weekStart === latest) devicesAtLatest.add(r.device);
    }
    const device: RankDevice = devicesAtLatest.size === 1 && devicesAtLatest.has("desktop") ? "desktop" : "mobile";
    const deviceRows = rows.filter((r) => r.device === device);

    // Lieu : celui du pays du site s'il a des relevés, sinon le plus fréquent.
    const counts = new Map<number, number>();
    for (const r of deviceRows) counts.set(r.locationCode, (counts.get(r.locationCode) ?? 0) + 1);
    const siteLocation = siteLocationOf(site.country);
    const locationCode = counts.has(siteLocation) ? siteLocation : ([...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? siteLocation);

    const inScope = new Set(keywords.filter((k) => k.locationCode === locationCode).map((k) => k.id));
    const points = deviceRows.filter((r) => r.locationCode === locationCode && inScope.has(r.keywordId));
    const volumeOf = (id: string): number | null => {
      const k = byId.get(id);
      return k ? volumeOfRow(k) : null;
    };
    const siteDemand = demandBySite.get(siteId);
    const demandOf = (id: string): number | null => {
      const k = byId.get(id);
      return k && siteDemand ? (siteDemand.get(normalizeQuery(k.query)) ?? null) : null;
    };
    const curve = curveForRankDevice(curvesBySite.get(siteId), device);
    const series = weeklySeries(points.map((p) => ({ keywordId: p.keywordId, weekStart: p.weekStart, position: p.position, ...reading(p, now) })), volumeOf, { ctr: curve ? ctrFromCurve(curve.points) : undefined, demandOf });
    const last = series[series.length - 1];
    // Dernière semaine relevée sans aucun mot-clé mesuré : le dire, sans reprendre les chiffres d'une semaine antérieure.
    const lastRead = points.filter((p) => p.status !== "ERREUR").reduce((max, p) => (p.weekStart > max ? p.weekStart : max), "");
    if (lastRead !== "" && (!last || lastRead > last.week)) {
      Object.assign(block, {
        device,
        lastWeek: lastRead,
        excludedCount: new Set(points.filter((p) => p.weekStart === lastRead && p.status !== "ERREUR").map((p) => p.keywordId)).size,
        sparkline: series
          .slice(-BLOCK_SPARKLINE_WEEKS)
          .map((w) => w.visibilityPct)
          .filter((v): v is number => v !== null),
      } satisfies Partial<SiteRankBlockData>);
      continue;
    }
    if (!last) {
      block.device = device;
      continue;
    }
    const before = series.length > 1 ? series[series.length - 2] : null;
    Object.assign(block, {
      device,
      lastWeek: last.week,
      visibilityPct: last.visibilityPct,
      previousVisibilityPct: before?.visibilityPct ?? null,
      averagePosition: last.averagePosition,
      observedAveragePosition: last.observedAveragePosition ?? null,
      unrankedCount: last.unrankedCount ?? 0,
      ...(last.excludedCount ? { excludedCount: last.excludedCount } : {}),
      previousAveragePosition: before?.averagePosition ?? null,
      estimatedTraffic: last.estimatedTraffic,
      checkedKeywords: last.checked,
      top3: last.top3,
      top10: last.top10,
      sparkline: series
        .slice(-BLOCK_SPARKLINE_WEEKS)
        .map((w) => w.visibilityPct)
        .filter((v): v is number => v !== null),
    } satisfies Partial<SiteRankBlockData>);
  }
  return out;
}
