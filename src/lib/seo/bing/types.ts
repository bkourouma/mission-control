/** Bing Webmaster Tools — types partagés entre le serveur et les écrans (aucun import serveur). */

export type BingStatus = "idle" | "running" | "ok" | "no-site" | "error";

export interface BingTotals {
  clicks: number;
  impressions: number;
  /** Null sans impression. */
  ctr: number | null;
}

export interface BingRowStat {
  key: string;
  clicks: number;
  impressions: number;
  ctr: number | null;
  /** Position moyenne d'affichage, pondérée par les impressions ; null si Bing ne la donne pas. */
  position: number | null;
}

export interface BingCrawlDayDto {
  date: string;
  crawledPages: number;
  crawlErrors: number;
  inIndex: number;
  inLinks: number;
  code2xx: number;
  code301: number;
  code302: number;
  code4xx: number;
  code5xx: number;
  blockedByRobotsTxt: number;
  dnsFailures: number;
  connectionTimeout: number;
  containsMalware: number;
  allOtherCodes: number;
}

export interface BingFeedDto {
  url: string;
  type: string;
  status: string;
  urlCount: number;
  submitted: string | null;
  lastCrawled: string | null;
}

export interface BingIssueDto {
  url: string;
  httpCode: number;
  labels: string[];
  inLinks: number;
}

export interface BingAdvice {
  id: string;
  level: "urgent" | "important" | "conseil";
  title: string;
  detail: string;
  href?: string;
  hrefLabel?: string;
}

export interface BingStateDto {
  status: BingStatus;
  siteUrl: string | null;
  error: string | null;
  visibleSites: string[];
  startedAt: string | null;
  lastSuccessAt: string | null;
}

export interface BingSiteView {
  siteId: string;
  domain: string;
  /** La clé BING_WEBMASTER_API_KEY est-elle renseignée sur le serveur ? */
  configured: boolean;
  archived: boolean;
  state: BingStateDto;
  days: number;
  /** Null tant qu'aucun jour de trafic n'est stocké. */
  period: { current: { from: string; to: string }; previous: { from: string; to: string } } | null;
  totals: BingTotals;
  previousTotals: BingTotals;
  series: { date: string; clicks: number; impressions: number }[];
  previousSeries: { date: string; clicks: number; impressions: number }[];
  crawlLatest: BingCrawlDayDto | null;
  crawlSeries: BingCrawlDayDto[];
  issues: BingIssueDto[];
  queries: BingRowStat[];
  pages: BingRowStat[];
  feeds: BingFeedDto[];
  quota: { daily: number | null; monthly: number | null };
  indexNowConfigured: boolean;
  google: { clicks: number; impressions: number } | null;
  advice: BingAdvice[];
}

/** Ligne du tableau « tous les sites ». */
export interface BingSiteSummary {
  siteId: string;
  name: string;
  domain: string;
  state: BingStateDto;
  totals: BingTotals;
  clicksChange: number | null;
  impressionsChange: number | null;
  inIndex: number | null;
  crawlErrors7d: number | null;
  urgent: number;
  important: number;
  googleClicks: number | null;
}
