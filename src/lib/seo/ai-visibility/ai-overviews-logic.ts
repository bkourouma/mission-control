import { hostMatchesDomain, normalizeDomain } from "@/lib/dataforseo/domain";
import { holdersKnown } from "@/lib/seo/rank-feature-holders";
import type { FeatureHolders, SerpFeature } from "@/lib/seo/rank-types";

/**
 * « AI Overview » (aperçu généré par l'IA en haut des résultats Google) lu dans les relevés de positions DÉJÀ stockés :
 * fonctions pures, sans base ni réseau. Aucun coût.
 */

/** Élément de la page de résultats qui désigne l'aperçu IA (clé de `SeoRankCheck.features`). */
export const AI_OVERVIEW_FEATURE: SerpFeature = "ai_overview";
/** Nombre maximal d'« autres domaines » cités, listés par mot-clé. */
export const MAX_OTHER_DOMAINS = 5;
/** Fenêtre de lecture (semaines). */
export const AI_OVERVIEWS_WEEKS = 26;

export type OverviewDevice = "desktop" | "mobile";

/** Un relevé, déjà décodé (JSON lus sans jamais lever). */
export interface OverviewCheck {
  keywordId: string;
  query: string;
  device: string;
  /** Lundi de la semaine, AAAA-MM-JJ. */
  weekStart: string;
  features: readonly SerpFeature[];
  ownFeatures: readonly SerpFeature[];
  featureHolders: FeatureHolders;
}

export interface OverviewKeywordRow {
  keywordId: string;
  query: string;
  /** Appareils sur lesquels l'aperçu IA a été relevé (la semaine du relevé). */
  devices: OverviewDevice[];
  weekStart: string;
  siteCited: boolean;
  /** Concurrents suivis cités dans l'aperçu IA. */
  competitors: string[];
  /** Faux pour un relevé ancien dont les occupants n'ont pas été enregistrés : « inconnu », jamais « aucun ». */
  competitorsKnown: boolean;
  /** Autres domaines cités (bornés à MAX_OTHER_DOMAINS). */
  otherDomains: string[];
  /** Nombre total d'autres domaines cités (pour « et n autres »). */
  otherCount: number;
}

export interface OverviewWeekPoint {
  weekStart: string;
  /** Mots-clés relevés cette semaine-là. */
  keywords: number;
  /** Dont ceux dont la page affiche un aperçu IA. */
  withOverview: number;
  /** Dont ceux où le site est cité dans l'aperçu IA. */
  siteCited: number;
}

export interface AiOverviewsSummary {
  /** Mots-clés suivis ayant au moins un relevé dans la fenêtre. */
  keywordsRead: number;
  /** Dont la dernière semaine relevée affiche un aperçu IA. */
  withOverview: number;
  /** Dont le site est cité. */
  siteCited: number;
  /** Dernière semaine relevée (tous mots-clés), null si aucun relevé. */
  latestWeek: string | null;
}

export interface AiOverviewsData {
  summary: AiOverviewsSummary;
  keywords: OverviewKeywordRow[];
  series: OverviewWeekPoint[];
}

function deviceOf(value: string): OverviewDevice | null {
  return value === "desktop" || value === "mobile" ? value : null;
}

interface WeekEval {
  hasOverview: boolean;
  devices: OverviewDevice[];
  siteCited: boolean;
  holders: string[];
  holdersKnown: boolean;
}

/** Évalue les relevés d'un mot-clé pour une semaine (un par appareil au plus). */
function evalWeek(checks: readonly OverviewCheck[], siteDomain: string): WeekEval {
  const devices = new Set<OverviewDevice>();
  const holders: string[] = [];
  let siteCited = false;
  let known = false;
  for (const check of checks) {
    if (!check.features.includes(AI_OVERVIEW_FEATURE)) continue;
    const device = deviceOf(check.device);
    if (device) devices.add(device);
    const names = (check.featureHolders[AI_OVERVIEW_FEATURE] ?? []).map(normalizeDomain).filter(Boolean);
    if (check.ownFeatures.includes(AI_OVERVIEW_FEATURE) || (siteDomain !== "" && names.some((d) => hostMatchesDomain(d, siteDomain)))) siteCited = true;
    if (holdersKnown(check)) known = true;
    for (const d of names) if (!holders.includes(d)) holders.push(d);
  }
  const hasOverview = checks.some((c) => c.features.includes(AI_OVERVIEW_FEATURE));
  return { hasOverview, devices: [...devices].sort(), siteCited, holders, holdersKnown: known };
}

/** Construit le tableau, les chiffres clés et l'évolution hebdomadaire. Entrées jamais modifiées. */
export function buildAiOverviews(input: { checks: readonly OverviewCheck[]; siteDomain: string; competitorDomains: readonly string[] }): AiOverviewsData {
  const siteDomain = normalizeDomain(input.siteDomain);
  const competitors = [...new Set(input.competitorDomains.map(normalizeDomain).filter(Boolean))].filter((d) => d !== siteDomain);

  // mot-clé -> semaine -> relevés
  const byKeyword = new Map<string, { query: string; weeks: Map<string, OverviewCheck[]> }>();
  for (const check of input.checks) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(check.weekStart)) continue;
    const entry = byKeyword.get(check.keywordId) ?? { query: check.query, weeks: new Map<string, OverviewCheck[]>() };
    const list = entry.weeks.get(check.weekStart) ?? [];
    list.push(check);
    entry.weeks.set(check.weekStart, list);
    byKeyword.set(check.keywordId, entry);
  }

  const seriesMap = new Map<string, OverviewWeekPoint>();
  const keywords: OverviewKeywordRow[] = [];
  let latestWeek: string | null = null;
  for (const [keywordId, entry] of byKeyword) {
    let last = "";
    for (const [week, checks] of entry.weeks) {
      if (week > last) last = week;
      const point = seriesMap.get(week) ?? { weekStart: week, keywords: 0, withOverview: 0, siteCited: 0 };
      const ev = evalWeek(checks, siteDomain);
      point.keywords += 1;
      if (ev.hasOverview) point.withOverview += 1;
      if (ev.hasOverview && ev.siteCited) point.siteCited += 1;
      seriesMap.set(week, point);
    }
    if (last && (latestWeek === null || last > latestWeek)) latestWeek = last;
    const ev = evalWeek(entry.weeks.get(last) ?? [], siteDomain);
    if (!ev.hasOverview) continue;
    const cited = ev.holders.filter((d) => !(siteDomain && hostMatchesDomain(d, siteDomain)));
    const inCompetitors = (d: string) => competitors.some((c) => hostMatchesDomain(d, c));
    const others = cited.filter((d) => !inCompetitors(d));
    keywords.push({
      keywordId,
      query: entry.query,
      devices: ev.devices,
      weekStart: last,
      siteCited: ev.siteCited,
      competitors: competitors.filter((c) => cited.some((d) => hostMatchesDomain(d, c))),
      competitorsKnown: ev.holdersKnown,
      otherDomains: others.slice(0, MAX_OTHER_DOMAINS),
      otherCount: others.length,
    });
  }
  keywords.sort((a, b) => a.query.localeCompare(b.query, "fr") || a.keywordId.localeCompare(b.keywordId));
  const series = [...seriesMap.values()].sort((a, b) => a.weekStart.localeCompare(b.weekStart));
  return {
    summary: { keywordsRead: byKeyword.size, withOverview: keywords.length, siteCited: keywords.filter((k) => k.siteCited).length, latestWeek },
    keywords,
    series,
  };
}

/** Lundi (AAAA-MM-JJ) de la première semaine lue : `weeks` semaines avant `now`. */
export function windowStart(now: Date, weeks: number = AI_OVERVIEWS_WEEKS): string {
  return new Date(now.getTime() - weeks * 7 * 86_400_000).toISOString().slice(0, 10);
}
