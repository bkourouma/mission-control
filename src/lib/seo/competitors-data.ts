/**
 * Lectures Prisma de l'écran Concurrents (SeoRankCheck, SeoKeywordMetric, SiteCompetitor, SeoKeyword) : aucune écriture,
 * aucun appel DataForSEO. Les calculs sont dans `competitors-rank.ts` (fonctions pures).
 *
 * Performance : le JSON `results` pèse lourd ; on ne le charge jamais pour plusieurs semaines à la fois. Chaque semaine
 * est lue par UNE requête (colonnes minimales), agrégée, puis jetée.
 */
import { READABLE_CHECK, measureCheck } from "@/lib/seo/rank-measure";
import { prisma } from "@/lib/db";
import { hostMatchesDomain, normalizeDomain } from "@/lib/dataforseo/domain";
import { languageCodeFor, locationCodeForCountry } from "@/lib/dataforseo/locations";
import type {
  ComparisonReport,
  ComparisonRow,
  CompetitorRef,
  CompetitorsContext,
  DiscoveryReport,
  DomainMetrics,
  SerpFeatureRow,
  SerpGapReport,
  VariationsReport,
  VisibilitySeries,
} from "./competitors-types";
import { VARIATION_KINDS } from "./competitors-types";
import { buildSerpGapData, serpGapCompetitors } from "./competitors-gap";
import {
  aggregateWeek,
  buildDiscovery,
  computeVariations,
  computeWeights,
  dedupeByKeyword,
  metricsForDomain,
  occupiedFeatureCount,
  pickReferenceWeek,
  serpFeatureStats,
  variationDepth,
} from "./competitors-rank";
import type { CheckInput } from "./competitors-rank";
import { ctrAt, ctrFromCurve, type CtrFn } from "./rank-ctr";
import { curveForRankDevice } from "./rank-ctr-calibration";
import { loadCtrCurves } from "./rank-ctr-store";
import { competitorsHoldingFeature, occupiedFeatureTotal } from "./rank-feature-holders";
import { MAX_TRACKED_COMPETITORS, RANK_DEVICES, parseFeatureHolders, parseRankResults, parseSerpFeatures } from "./rank-types";
import type { FeatureHolders, IsoDay, RankDevice, SerpFeature, VariationWindow } from "./rank-types";

// ─────────────────────────────────────────────────────────────
// Préparation commune
// ─────────────────────────────────────────────────────────────

interface SiteScope {
  id: string;
  name: string;
  domain: string;
  country: string;
  languageCode: string;
  locationCode: number | null;
  archived: boolean;
  competitors: (CompetitorRef & { createdAt: Date })[];
}

async function loadSite(siteId: string): Promise<SiteScope | null> {
  const site = await prisma.site.findUnique({
    where: { id: siteId },
    select: {
      id: true,
      name: true,
      domain: true,
      country: true,
      language: true,
      archivedAt: true,
      competitors: { select: { id: true, domain: true, name: true, createdAt: true } },
    },
  });
  if (!site) return null;
  return {
    id: site.id,
    name: site.name,
    domain: normalizeDomain(site.domain),
    country: site.country,
    languageCode: languageCodeFor(site.language),
    locationCode: locationCodeForCountry(site.country) ?? null,
    archived: site.archivedAt !== null,
    competitors: site.competitors
      .map((c) => ({ id: c.id, domain: normalizeDomain(c.domain), name: c.name, createdAt: c.createdAt }))
      .sort((a, b) => a.domain.localeCompare(b.domain)),
  };
}

/** Semaines (lundis) ayant des relevés pour cet appareil, ordre croissant. Lecture légère : aucune colonne lourde. */
async function listWeeks(siteId: string, device: RankDevice): Promise<IsoDay[]> {
  const rows = await prisma.seoRankCheck.groupBy({ by: ["weekStart"], where: { siteId, device, ...READABLE_CHECK } });
  return rows.map((r) => r.weekStart).sort();
}

// ─────────────────────────────────────────────────────────────
// Volumes (SeoKeywordMetric)
// ─────────────────────────────────────────────────────────────

const volumeKey = (query: string, loc: number, lang: string) => `${query}|${loc}|${lang}`;
const CHUNK = 500;

/** Cache de volumes le temps d'un chargement : une même requête n'est lue qu'une fois sur toutes les semaines. */
class VolumeCache {
  private readonly known = new Map<string, number | null>();

  async resolve(wanted: { query: string; loc: number; lang: string }[]): Promise<void> {
    const missing = wanted.filter((w) => !this.known.has(volumeKey(w.query, w.loc, w.lang)));
    const queries = [...new Set(missing.map((m) => m.query))];
    for (let i = 0; i < queries.length; i += CHUNK) {
      const rows = await prisma.seoKeywordMetric.findMany({
        where: { query: { in: queries.slice(i, i + CHUNK) } },
        select: { query: true, locationCode: true, languageCode: true, volume: true },
      });
      for (const r of rows) this.known.set(volumeKey(r.query, r.locationCode, r.languageCode), r.volume);
    }
    for (const m of missing) {
      const k = volumeKey(m.query, m.loc, m.lang);
      if (!this.known.has(k)) this.known.set(k, null);
    }
  }

  get(query: string, loc: number, lang: string): number | null {
    return this.known.get(volumeKey(query, loc, lang)) ?? null;
  }
}

// ─────────────────────────────────────────────────────────────
// Lecture d'une semaine
// ─────────────────────────────────────────────────────────────

interface WeekCheck extends CheckInput {
  features: SerpFeature[];
  ownFeatures: SerpFeature[];
  /** Occupants des éléments ("{}" pour un relevé d'avant leur enregistrement : voir rank-feature-holders.ts). */
  featureHolders: FeatureHolders;
}

/**
 * Relevés d'une semaine pour un appareil : UNE requête, colonnes minimales, dédoublonnés par mot-clé (le plus récent),
 * requête jointe, volume résolu (lieu du relevé, ou lieu du site s'il est inconnu).
 */
async function loadWeek(site: SiteScope, device: RankDevice, week: IsoDay, volumes: VolumeCache, withFeatures: boolean, onExcluded?: (count: number, keywordIds: string[]) => void): Promise<WeekCheck[]> {
  const rows = await prisma.seoRankCheck.findMany({
    where: { siteId: site.id, device, weekStart: week, ...READABLE_CHECK },
    select: {
      status: true,
      depthRead: true,
      keywordId: true,
      locationCode: true,
      languageCode: true,
      checkedAt: true,
      position: true,
      url: true,
      results: true,
      features: withFeatures,
      ownFeatures: withFeatures,
      featureHolders: withFeatures,
      keyword: { select: { query: true } },
    },
  });
  const latestRows = dedupeByKeyword(rows);
  // Absence du site non établie : le mot-clé sort des calculs, pour le site comme pour les concurrents.
  const kept = latestRows.filter((r) => measureCheck(r) !== "unknown");
  onExcluded?.(latestRows.length - kept.length, latestRows.filter((r) => measureCheck(r) === "unknown").map((r) => r.keywordId));
  const siteLoc = site.locationCode ?? 0;
  const resolved = kept.map((r) => ({
    row: r,
    query: r.keyword.query.trim().toLowerCase(),
    loc: r.locationCode || siteLoc,
    lang: r.languageCode || site.languageCode,
  }));
  await volumes.resolve(resolved.map((r) => ({ query: r.query, loc: r.loc, lang: r.lang })));
  return resolved.map(({ row, query, loc, lang }) => ({
    keywordId: row.keywordId,
    query,
    volume: volumes.get(query, loc, lang),
    position: row.position,
    url: row.url,
    results: parseRankResults(row.results),
    features: withFeatures ? parseSerpFeatures(row.features) : [],
    ownFeatures: withFeatures ? parseSerpFeatures(row.ownFeatures) : [],
    featureHolders: withFeatures ? parseFeatureHolders(row.featureHolders) : {},
  }));
}

// ─────────────────────────────────────────────────────────────
// 1) Contexte
// ─────────────────────────────────────────────────────────────

/** Site, concurrents suivis et appareil retenu. null si le site n'existe pas. */
export async function loadCompetitorsContext(siteId: string, opts: { device?: RankDevice | null } = {}): Promise<CompetitorsContext | null> {
  const site = await loadSite(siteId);
  if (!site) return null;

  const [grouped, trackedKeywords] = await Promise.all([
    prisma.seoRankCheck.groupBy({ by: ["device"], where: { siteId, ...READABLE_CHECK } }),
    // Mots-clés suivis du site : même définition que Positions (rattachés au site, statut TRACKED).
    prisma.seoKeyword.count({ where: { seoSiteId: siteId, status: "TRACKED" } }),
  ]);
  const present = new Set(grouped.map((g) => g.device));
  const devicesWithData = RANK_DEVICES.filter((d) => present.has(d));
  const requested: RankDevice = opts.device ?? "mobile";
  const device: RankDevice = devicesWithData.includes(requested) ? requested : (devicesWithData[0] ?? "mobile");

  const latest = devicesWithData.includes(device) ? ((await listWeeks(siteId, device)).at(-1) ?? null) : null;
  // Mots-clés (lignes SeoKeyword) relevés cette semaine : une ligne relevée à deux lieux (historique) compte une fois ; une requête
  // suivie dans deux lieux, ce sont deux mots-clés, comptés deux fois (chaque lieu suivi compte comme un mot-clé, comme dans Positions).
  // Seuls les mots-clés mesurés sont comptés ; les autres sont annoncés à part.
  const read = latest ? await prisma.seoRankCheck.findMany({ where: { siteId, device, weekStart: latest, ...READABLE_CHECK }, select: { keywordId: true, position: true, status: true, depthRead: true } }) : [];
  const keywordCount = new Set(read.filter((r) => measureCheck(r) !== "unknown").map((r) => r.keywordId)).size;
  const excludedCount = new Set(read.map((r) => r.keywordId)).size - keywordCount;

  return {
    site: {
      id: site.id,
      name: site.name,
      domain: site.domain,
      country: site.country,
      languageCode: site.languageCode,
      locationCode: site.locationCode,
    },
    competitors: site.competitors.map(({ id, domain, name }) => ({ id, domain, name })),
    device,
    devicesWithData,
    latestWeek: latest,
    keywordCount,
    ...(excludedCount ? { excludedCount } : {}),
    trackedKeywords,
    archived: site.archived,
  };
}

// ─────────────────────────────────────────────────────────────
// 2) Comparaison
// ─────────────────────────────────────────────────────────────

/** Comparaison site vs concurrents suivis (indicateurs de la dernière semaine, précédente, et courbe de visibilité sur `weeks` semaines). */
export async function loadComparison(siteId: string, opts: { device: RankDevice; weeks: number }): Promise<ComparisonReport> {
  const empty: ComparisonReport = {
    device: opts.device,
    weeks: [],
    latestWeek: null,
    previousWeek: null,
    keywordCount: 0,
    volumeWeighted: false,
    keywordsWithVolume: 0,
    rows: [],
    series: [],
    serpFeatures: [],
  };
  const site = await loadSite(siteId);
  if (!site) return empty;

  const all = await listWeeks(siteId, opts.device);
  const latestWeek = all.at(-1) ?? null;
  const previousWeek = all.length >= 2 ? all[all.length - 2] : null;
  const count = Math.max(1, Math.floor(opts.weeks) || 1);
  const weeks = all.slice(-count);

  const targets = [
    { domain: site.domain, name: site.name as string | null, isSite: true },
    ...site.competitors.map((c) => ({ domain: c.domain, name: c.name, isSite: false })),
  ];
  const volumes = new VolumeCache();
  // Même courbe de taux de clic que les écrans Positions (calibrée du site pour l'appareil, sinon standard), pour le site et les concurrents.
  const chosenCurve = curveForRankDevice(await loadCtrCurves(siteId), opts.device);
  const ctr: CtrFn = chosenCurve ? ctrFromCurve(chosenCurve.points) : ctrAt;
  const metricsByWeek = new Map<IsoDay, Map<string, DomainMetrics>>();
  let latestChecks: WeekCheck[] = [];
  let latestWeights = computeWeights([]);
  let excludedCount = 0;

  // Une requête par semaine ; la semaine est agrégée puis jetée (seule la dernière garde ses éléments SERP).
  const toRead = [...new Set([...weeks, ...(previousWeek ? [previousWeek] : [])])].sort();
  for (const week of toRead) {
    let excluded = 0;
    const checks = await loadWeek(site, opts.device, week, volumes, week === latestWeek, (n) => {
      excluded = n;
      if (week === latestWeek) excludedCount = n;
    });
    // Semaine sans aucun mot-clé mesuré : pas d'indicateurs (ni ligne, ni point de courbe), jamais des zéros.
    if (checks.length === 0 && excluded > 0) continue;
    const weights = computeWeights(checks);
    const perDomain = new Map<string, DomainMetrics>();
    for (const t of targets) perDomain.set(t.domain, metricsForDomain(checks, weights, t, ctr));
    metricsByWeek.set(week, perDomain);
    if (week === latestWeek) {
      latestChecks = checks.map((c) => ({ ...c, results: [] })); // les entrées ne servent plus : on les libère
      latestWeights = weights;
    }
  }

  // Dernière semaine sans aucun mot-clé mesuré : les éléments occupés sont inconnus, pas nuls.
  const unmeasured = latestChecks.length === 0 && excludedCount > 0;
  const rows: ComparisonRow[] = targets.map((t) => ({
    domain: t.domain,
    name: t.name,
    isSite: t.isSite,
    current: latestWeek ? (metricsByWeek.get(latestWeek)?.get(t.domain) ?? null) : null,
    previous: previousWeek ? (metricsByWeek.get(previousWeek)?.get(t.domain) ?? null) : null,
    // Site : ownFeatures (cohérent avec featureHolders). Concurrent : lu dans featureHolders ; null si aucun relevé de la semaine
    // n'a enregistré les occupants (relevés anciens : donnée absente, pas zéro).
    occupiedFeatures: unmeasured ? null : t.isSite ? occupiedFeatureCount(latestChecks) : occupiedFeatureTotal(latestChecks, t.domain),
  }));
  const series: VisibilitySeries[] = targets.map((t) => ({
    domain: t.domain,
    isSite: t.isSite,
    points: weeks.map((week) => ({ week, value: metricsByWeek.get(week)?.get(t.domain)?.visibilityPct ?? null })),
  }));

  return {
    device: opts.device,
    weeks,
    latestWeek,
    previousWeek,
    keywordCount: latestChecks.length,
    ...(excludedCount ? { excludedCount } : {}),
    volumeWeighted: latestWeights.volumeWeighted,
    keywordsWithVolume: latestWeights.keywordsWithVolume,
    rows,
    series,
    serpFeatures: serpFeatureStats(latestChecks).map(
      (stat): SerpFeatureRow => ({ ...stat, competitors: competitorsHoldingFeature(latestChecks, stat.feature, site.competitors.map((c) => c.domain)) }),
    ),
  };
}

// ─────────────────────────────────────────────────────────────
// 3) Découverte
// ─────────────────────────────────────────────────────────────

/** Domaines les plus présents sur les mots-clés suivis, nouveaux venus, plus fortes progressions. */
export async function loadDiscovery(
  siteId: string,
  opts: { device: RankDevice; windowDays: VariationWindow; showGeneric: boolean },
): Promise<DiscoveryReport> {
  const base: DiscoveryReport = {
    device: opts.device,
    latestWeek: null,
    referenceWeek: null,
    windowDays: opts.windowDays,
    depth: 100,
    keywordCount: 0,
    mostPresent: [],
    newcomers: [],
    risers: [],
    hiddenGeneric: 0,
    trackedCount: 0,
    maxTracked: MAX_TRACKED_COMPETITORS,
  };
  const site = await loadSite(siteId);
  if (!site) return base;
  const trackedDomains = site.competitors.map((c) => c.domain);
  base.trackedCount = trackedDomains.length;

  const weeks = await listWeeks(siteId, opts.device);
  const latestWeek = weeks.at(-1) ?? null;
  if (!latestWeek) return base;
  const referenceWeek = pickReferenceWeek(weeks, latestWeek, opts.windowDays);

  const volumes = new VolumeCache();
  // Une semaine à la fois : on agrège puis on libère les relevés avant de lire l'autre.
  let excludedCount = 0;
  const latest = aggregateWeek(await loadWeek(site, opts.device, latestWeek, volumes, false, (n) => (excludedCount = n)), site.domain, trackedDomains);
  const reference = referenceWeek ? aggregateWeek(await loadWeek(site, opts.device, referenceWeek, volumes, false), site.domain, trackedDomains) : null;

  const result = buildDiscovery({ latest, reference, trackedDomains, showGeneric: opts.showGeneric });
  return {
    ...base,
    latestWeek,
    referenceWeek,
    depth: result.depth,
    keywordCount: latest.keywordCount,
    ...(excludedCount ? { excludedCount } : {}),
    mostPresent: result.mostPresent,
    newcomers: result.newcomers,
    risers: result.risers,
    hiddenGeneric: result.hiddenGeneric,
  };
}

// ─────────────────────────────────────────────────────────────
// 4) Variations
// ─────────────────────────────────────────────────────────────

/** Gagnés, perdus, en hausse, en baisse d'un domaine (le site ou un concurrent suivi) entre la dernière semaine et la semaine de référence. */
export async function loadVariations(
  siteId: string,
  opts: { device: RankDevice; windowDays: VariationWindow; domain: string },
): Promise<VariationsReport> {
  const domain = normalizeDomain(opts.domain);
  const base: VariationsReport = {
    domain,
    isSite: false,
    device: opts.device,
    latestWeek: null,
    referenceWeek: null,
    windowDays: opts.windowDays,
    depth: 100,
    counts: Object.fromEntries(VARIATION_KINDS.map((k) => [k, 0])) as VariationsReport["counts"],
    comparedKeywords: 0,
    rows: [],
  };
  const site = await loadSite(siteId);
  if (!site) return base;
  const isSite = hostMatchesDomain(domain, site.domain);
  base.isSite = isSite;

  const weeks = await listWeeks(siteId, opts.device);
  const latestWeek = weeks.at(-1) ?? null;
  if (!latestWeek) return base;
  const referenceWeek = pickReferenceWeek(weeks, latestWeek, opts.windowDays);
  base.latestWeek = latestWeek;
  base.referenceWeek = referenceWeek;
  if (!referenceWeek) return base;

  const volumes = new VolumeCache();
  const trackedDomains = site.competitors.map((c) => c.domain);
  const excluded = new Set<string>();
  const noteExcluded = (_: number, ids: string[]) => ids.forEach((id) => excluded.add(id));
  const reference = await loadWeek(site, opts.device, referenceWeek, volumes, false, noteExcluded);
  const referenceDepth = aggregateWeek(reference, site.domain, trackedDomains).depth;
  const latest = await loadWeek(site, opts.device, latestWeek, volumes, false, noteExcluded);

  const competitor = site.competitors.find((c) => c.domain === domain);
  const depth = variationDepth({ referenceDepth, isSite, trackedSince: competitor?.createdAt ?? null, referenceWeek });
  const out = computeVariations({ latest, reference, target: { domain, isSite }, depth });
  return { ...base, depth, counts: out.counts, comparedKeywords: out.comparedKeywords, ...(excluded.size ? { excludedCount: excluded.size } : {}), rows: out.rows };
}

// ─────────────────────────────────────────────────────────────
// 4 bis) Écart gratuit sur les relevés (repli de l'écart Labs)
// ─────────────────────────────────────────────────────────────

/**
 * Écart de mots-clés calculé sur les pages de résultats DÉJÀ relevées (dernière semaine, un appareil) pour les mots-clés
 * suivis : aucun appel DataForSEO, aucun coût. Appareil : celui demandé s'il a des relevés, sinon l'autre.
 * null si le site n'existe pas.
 */
export async function loadSerpGap(siteId: string, opts: { competitors: string[]; device?: RankDevice | null }): Promise<SerpGapReport | null> {
  const site = await loadSite(siteId);
  if (!site) return null;
  // 400 si aucun concurrent ne reste (tous égaux au site ou à ses sous-domaines), avant toute lecture des relevés.
  const competitors = serpGapCompetitors(site.domain, opts.competitors);

  const grouped = await prisma.seoRankCheck.groupBy({ by: ["device"], where: { siteId, ...READABLE_CHECK } });
  const present = new Set(grouped.map((g) => g.device));
  const devicesWithData = RANK_DEVICES.filter((d) => present.has(d));
  const requested: RankDevice = opts.device ?? "mobile";
  const device: RankDevice = devicesWithData.includes(requested) ? requested : (devicesWithData[0] ?? "mobile");

  const latestWeek = devicesWithData.length > 0 ? ((await listWeeks(siteId, device)).at(-1) ?? null) : null;
  if (!latestWeek) {
    return {
      device,
      latestWeek: null,
      depth: 100,
      keywordCount: 0,
      data: null,
      message: "Aucun relevé de positions pour ce site : suivez des mots-clés (écran Positions) pour obtenir un écart gratuit sur vos relevés.",
    };
  }
  const checks = await loadWeek(site, device, latestWeek, new VolumeCache(), false);
  const depth = aggregateWeek(checks, site.domain, site.competitors.map((c) => c.domain)).depth;
  const data = buildSerpGapData(checks, { site: site.domain, competitors, depth });
  return { device, latestWeek, depth, keywordCount: checks.length, data, message: null };
}

// ─────────────────────────────────────────────────────────────
// 5) Requêtes suivies
// ─────────────────────────────────────────────────────────────

/** Requêtes (minuscules) déjà suivies par le site (SeoKeyword.seoSiteId), pour marquer « déjà suivi » dans l'écart de mots-clés. */
export async function loadTrackedQueries(siteId: string): Promise<string[]> {
  const rows = await prisma.seoKeyword.findMany({ where: { seoSiteId: siteId }, select: { query: true } });
  return [...new Set(rows.map((r) => r.query.trim().toLowerCase()))];
}
