/** Bing Webmaster Tools — lectures pour les écrans (un site, puis tous les sites). Aucune requête vers Bing ici. */
import { bingConfigured } from "@/lib/bing/client";
import { prisma } from "@/lib/db";
import { notFound } from "@/lib/http";
import { aggregateStats, bingAdvice, bingWindow, decodeIssues, relativeChange, totalsOf, type BingStatRow } from "./logic";
import type { BingCrawlDayDto, BingFeedDto, BingSiteSummary, BingSiteView, BingStateDto, BingStatus } from "./types";

const TOP_ROWS = 200;

function parseJsonArray<T>(raw: string | null | undefined): T[] {
  try {
    const v: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    return [];
  }
}

type StateRow = { status: string; siteUrl: string | null; error: string | null; visibleSites: string; startedAt: Date | null; lastSuccessAt: Date | null } | null;

function stateDto(row: StateRow): BingStateDto {
  return {
    status: (row?.status ?? "idle") as BingStatus,
    siteUrl: row?.siteUrl ?? null,
    error: row?.error ?? null,
    visibleSites: parseJsonArray<string>(row?.visibleSites).filter((s) => typeof s === "string"),
    startedAt: row?.startedAt?.toISOString() ?? null,
    lastSuccessAt: row?.lastSuccessAt?.toISOString() ?? null,
  };
}

const CRAWL_SELECT = {
  date: true,
  crawledPages: true,
  crawlErrors: true,
  inIndex: true,
  inLinks: true,
  code2xx: true,
  code301: true,
  code302: true,
  code4xx: true,
  code5xx: true,
  blockedByRobotsTxt: true,
  dnsFailures: true,
  connectionTimeout: true,
  containsMalware: true,
  allOtherCodes: true,
} as const;

async function googleTotals(siteId: string, from: string, to: string): Promise<{ clicks: number; impressions: number } | null> {
  const agg = await prisma.gscDay.aggregate({ where: { siteId, device: "ALL", date: { gte: from, lte: to } }, _sum: { clicks: true, impressions: true }, _count: true });
  return agg._count > 0 ? { clicks: agg._sum.clicks ?? 0, impressions: agg._sum.impressions ?? 0 } : null;
}

export async function getBingSiteView(siteId: string, days: number): Promise<BingSiteView> {
  const site = await prisma.site.findUnique({
    where: { id: siteId },
    select: { id: true, domain: true, archivedAt: true, indexNowKey: true, bingState: true },
  });
  if (!site) throw notFound("Site");
  const st = site.bingState;
  const latest = await prisma.bingTrafficDay.findFirst({ where: { siteId }, orderBy: { date: "desc" }, select: { date: true } });
  const period = latest ? bingWindow(latest.date, days) : null;

  const [traffic, prevTraffic, queryRows, pageRows, crawlSeries, issues, google] = period
    ? await Promise.all([
        prisma.bingTrafficDay.findMany({ where: { siteId, date: { gte: period.current.from, lte: period.current.to } }, orderBy: { date: "asc" }, select: { date: true, clicks: true, impressions: true } }),
        prisma.bingTrafficDay.findMany({ where: { siteId, date: { gte: period.previous.from, lte: period.previous.to } }, orderBy: { date: "asc" }, select: { date: true, clicks: true, impressions: true } }),
        prisma.bingQueryStat.findMany({ where: { siteId, date: { gte: period.current.from, lte: period.current.to } } }),
        prisma.bingPageStat.findMany({ where: { siteId, date: { gte: period.current.from, lte: period.current.to } } }),
        prisma.bingCrawlDay.findMany({ where: { siteId }, orderBy: { date: "asc" }, select: CRAWL_SELECT }),
        prisma.bingCrawlIssue.findMany({ where: { siteId }, orderBy: [{ inLinks: "desc" }, { url: "asc" }], take: 500 }),
        googleTotals(siteId, period.current.from, period.current.to),
      ])
    : await Promise.all([
        Promise.resolve([]),
        Promise.resolve([]),
        Promise.resolve([]),
        Promise.resolve([]),
        prisma.bingCrawlDay.findMany({ where: { siteId }, orderBy: { date: "asc" }, select: CRAWL_SELECT }),
        prisma.bingCrawlIssue.findMany({ where: { siteId }, orderBy: [{ inLinks: "desc" }, { url: "asc" }], take: 500 }),
        Promise.resolve(null),
      ]);

  const asStat = (r: { date: string; clicks: number; impressions: number; avgClickPosition: number; avgImpressionPosition: number }, key: string): BingStatRow => ({ ...r, key });
  const queries = aggregateStats(queryRows.map((r) => asStat(r, r.query)));
  const pages = aggregateStats(pageRows.map((r) => asStat(r, r.page)));
  const totals = totalsOf(traffic);
  const feeds = parseJsonArray<BingFeedDto>(st?.feeds);
  const crawl = crawlSeries as BingCrawlDayDto[];

  const advice =
    st?.status === "ok" || (st?.lastSuccessAt ?? null) !== null
      ? bingAdvice({
          siteId,
          domain: site.domain,
          feeds,
          indexNowConfigured: Boolean(site.indexNowKey),
          crawl,
          issues,
          totals,
          queries,
          googleClicks: google?.clicks ?? null,
        })
      : [];

  return {
    siteId,
    domain: site.domain,
    configured: bingConfigured(),
    archived: site.archivedAt !== null,
    state: stateDto(st),
    days,
    period,
    totals,
    previousTotals: totalsOf(prevTraffic),
    series: traffic,
    previousSeries: prevTraffic,
    crawlLatest: crawl.at(-1) ?? null,
    crawlSeries: crawl,
    issues: issues.map((i) => ({ url: i.url, httpCode: i.httpCode, labels: decodeIssues(i.issues), inLinks: i.inLinks })),
    queries: queries.slice(0, TOP_ROWS),
    pages: pages.slice(0, TOP_ROWS),
    feeds,
    quota: { daily: st?.quotaDaily ?? null, monthly: st?.quotaMonthly ?? null },
    indexNowConfigured: Boolean(site.indexNowKey),
    google,
    advice,
  };
}

/** Tableau de suivi de tous les sites non archivés. */
export async function getBingAllSites(days: number): Promise<{ configured: boolean; sites: BingSiteSummary[] }> {
  const sites = await prisma.site.findMany({ where: { archivedAt: null }, select: { id: true, name: true }, orderBy: { name: "asc" } });
  const views = await Promise.all(sites.map((s) => getBingSiteView(s.id, days).then((v) => ({ name: s.name, v }))));
  return {
    configured: bingConfigured(),
    sites: views.map(({ name, v }) => ({
      siteId: v.siteId,
      name,
      domain: v.domain,
      state: v.state,
      totals: v.totals,
      clicksChange: relativeChange(v.totals.clicks, v.previousTotals.clicks),
      impressionsChange: relativeChange(v.totals.impressions, v.previousTotals.impressions),
      inIndex: v.crawlLatest?.inIndex ?? null,
      crawlErrors7d: v.crawlSeries.length > 0 ? v.crawlSeries.slice(-7).reduce((a, d) => a + d.crawlErrors, 0) : null,
      urgent: v.advice.filter((a) => a.level === "urgent").length,
      important: v.advice.filter((a) => a.level === "important").length,
      googleClicks: v.google?.clicks ?? null,
    })),
  };
}
