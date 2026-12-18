import { describe, expect, it } from "vitest";
import { explainBingError } from "@/lib/bing/client";
import { aggregateStats, bingAdvice, bingWindow, decodeIssues, matchBingSite, parseBingDate, parseBingPeriod, parseCrawl, parseFeeds, parseStats, parseTraffic, parseUserSites, type BingAdviceInput } from "./logic";
import type { BingCrawlDayDto } from "./types";

describe("parseBingDate", () => {
  it("lit le jour dans le fuseau indiqué par Bing", () => {
    expect(parseBingDate("/Date(1316156400000-0700)/")).toBe("2011-09-16"); // 07:00 UTC = minuit du Pacifique
    expect(parseBingDate("/Date(1316156400000)/")).toBe("2011-09-16");
    expect(parseBingDate("/Date(1316131200000+0200)/")).toBe("2011-09-16"); // 00:00 UTC = 02:00 à +0200
  });
  it("rejette ce qui n'est pas une date Bing", () => {
    expect(parseBingDate("2011-09-16")).toBeNull();
    expect(parseBingDate(null)).toBeNull();
  });
});

describe("matchBingSite", () => {
  const sites = parseUserSites([
    { Url: "http://www.exemple.com/", IsVerified: true },
    { Url: "https://www.exemple.com/", IsVerified: true },
    { Url: "https://exemple.com/blog/", IsVerified: false },
    { Url: "https://autre.ci/", IsVerified: true },
  ]);
  it("préfère le site vérifié en https, sans tenir compte de www", () => {
    expect(matchBingSite(sites, "exemple.com")).toBe("https://www.exemple.com/");
    expect(matchBingSite(sites, "https://www.autre.ci")).toBe("https://autre.ci/");
  });
  it("null quand aucun site ne correspond", () => {
    expect(matchBingSite(sites, "inconnu.net")).toBeNull();
    expect(matchBingSite([], "exemple.com")).toBeNull();
  });
});

describe("lecture des réponses", () => {
  it("trafic : un point par jour, trié, doublons additionnés", () => {
    const rows = parseTraffic([
      { Date: "/Date(1700035200000-0800)/", Clicks: 3, Impressions: 40 },
      { Date: "/Date(1699948800000-0800)/", Clicks: 1, Impressions: 10 },
      { Date: "/Date(1700035200000-0800)/", Clicks: 2, Impressions: 5 },
      { Date: "pas une date", Clicks: 9, Impressions: 9 },
    ]);
    expect(rows).toEqual([
      { date: "2023-11-14", clicks: 1, impressions: 10 },
      { date: "2023-11-15", clicks: 5, impressions: 45 },
    ]);
  });
  it("requêtes : clé obligatoire, positions conservées", () => {
    const rows = parseStats([
      { Date: "/Date(1700035200000-0800)/", Query: "agence seo abidjan", Clicks: 2, Impressions: 30, AvgClickPosition: 3, AvgImpressionPosition: 5 },
      { Date: "/Date(1700035200000-0800)/", Query: "", Clicks: 1, Impressions: 1 },
    ]);
    expect(rows).toEqual([{ date: "2023-11-15", key: "agence seo abidjan", clicks: 2, impressions: 30, avgClickPosition: 3, avgImpressionPosition: 5 }]);
  });
  it("exploration : tous les compteurs, 0 quand absents", () => {
    const [d] = parseCrawl([{ Date: "/Date(1700035200000-0800)/", CrawledPages: 12, InIndex: 40, Code4xx: 2 }]);
    expect(d).toMatchObject({ date: "2023-11-15", crawledPages: 12, inIndex: 40, code4xx: 2, code5xx: 0, containsMalware: 0 });
  });
  it("sitemaps", () => {
    expect(parseFeeds([{ Url: "https://exemple.com/sitemap.xml", Type: "Sitemap", Status: "Success", UrlCount: 12, Submitted: "/Date(1700035200000-0800)/" }])).toEqual([
      { url: "https://exemple.com/sitemap.xml", type: "Sitemap", status: "Success", urlCount: 12, submitted: "2023-11-15", lastCrawled: null },
    ]);
  });
  it("drapeaux d'erreur combinés", () => {
    expect(decodeIssues(0)).toEqual([]);
    expect(decodeIssues(4 | 64)).toEqual(["Page introuvable ou refusée (4xx)", "Page importante bloquée par robots.txt"]);
    expect(decodeIssues(1024)).toEqual(["Autre problème signalé par Bing"]);
  });
});

describe("période et agrégats", () => {
  it("fenêtre de N jours finissant au dernier jour connu", () => {
    expect(bingWindow("2026-12-15", 7)).toEqual({ current: { from: "2026-12-09", to: "2026-12-15" }, previous: { from: "2026-12-02", to: "2026-12-08" } });
    expect(parseBingPeriod("90")).toBe(90);
    expect(parseBingPeriod("12")).toBe(28);
    expect(parseBingPeriod(undefined)).toBe(28);
  });
  it("somme par requête, position pondérée par les impressions", () => {
    const rows = aggregateStats([
      { date: "2026-12-01", key: "a", clicks: 1, impressions: 10, avgClickPosition: 2, avgImpressionPosition: 2 },
      { date: "2026-12-08", key: "a", clicks: 1, impressions: 30, avgClickPosition: 2, avgImpressionPosition: 6 },
      { date: "2026-12-08", key: "b", clicks: 5, impressions: 5, avgClickPosition: -1, avgImpressionPosition: -1 },
    ]);
    expect(rows[0]).toEqual({ key: "b", clicks: 5, impressions: 5, ctr: 1, position: null });
    expect(rows[1]).toEqual({ key: "a", clicks: 2, impressions: 40, ctr: 0.05, position: 5 });
  });
});

const day = (date: string, over: Partial<BingCrawlDayDto> = {}): BingCrawlDayDto => ({
  date,
  crawledPages: 10,
  crawlErrors: 0,
  inIndex: 100,
  inLinks: 5,
  code2xx: 10,
  code301: 0,
  code302: 0,
  code4xx: 0,
  code5xx: 0,
  blockedByRobotsTxt: 0,
  dnsFailures: 0,
  connectionTimeout: 0,
  containsMalware: 0,
  allOtherCodes: 0,
  ...over,
});

const healthy: BingAdviceInput = {
  siteId: "s1",
  domain: "exemple.com",
  feeds: [{ url: "https://exemple.com/sitemap.xml", type: "Sitemap", status: "Success", urlCount: 10, submitted: null, lastCrawled: null }],
  indexNowConfigured: true,
  crawl: [day("2026-11-10"), day("2026-12-10")],
  issues: [],
  totals: { clicks: 10, impressions: 500, ctr: 0.02 },
  queries: [],
  googleClicks: 100,
};

describe("bingAdvice", () => {
  it("site en ordre : aucun conseil", () => {
    expect(bingAdvice(healthy)).toEqual([]);
  });
  it("sans sitemap ni IndexNow : deux points importants, IndexNow pointe vers l'écran Robots", () => {
    const a = bingAdvice({ ...healthy, feeds: [], indexNowConfigured: false });
    expect(a.map((x) => x.id)).toEqual(["no-sitemap", "indexnow"]);
    expect(a[1].href).toBe("/seo/s1/robots");
  });
  it("erreurs d'exploration récentes : les urgents d'abord", () => {
    const a = bingAdvice({ ...healthy, crawl: [day("2026-12-09", { code4xx: 3 }), day("2026-12-10", { code5xx: 2 })], issues: [{ url: "https://exemple.com/x", httpCode: 200, issues: 64, inLinks: 3 }] });
    expect(a.map((x) => [x.id, x.level])).toEqual([
      ["5xx", "urgent"],
      ["important-blocked", "urgent"],
      ["4xx", "important"],
    ]);
  });
  it("baisse de l'index de plus de 20 % en un mois", () => {
    const a = bingAdvice({ ...healthy, crawl: [day("2026-11-10", { inIndex: 100 }), day("2026-12-10", { inIndex: 70 })] });
    expect(a.map((x) => x.id)).toEqual(["index-drop"]);
  });
  it("requêtes à portée, CTR faible et part de Bing faible", () => {
    const a = bingAdvice({
      ...healthy,
      totals: { clicks: 2, impressions: 400, ctr: 0.005 },
      queries: [
        { key: "proche", clicks: 0, impressions: 50, ctr: 0, position: 7 },
        { key: "peu cliquée", clicks: 1, impressions: 200, ctr: 0.005, position: 2 },
      ],
    });
    expect(a.map((x) => x.id)).toEqual(["striking", "low-ctr", "bing-share"]);
    expect(a[0].detail).toContain("« proche » (7.0)");
  });
  it("sitemap en erreur", () => {
    const a = bingAdvice({ ...healthy, feeds: [{ ...healthy.feeds[0], status: "Failed" }] });
    expect(a.map((x) => x.id)).toEqual(["sitemap-error"]);
  });
});

describe("explainBingError", () => {
  it("traduit les erreurs connues sans jamais citer la clé", () => {
    expect(explainBingError(400, { ErrorCode: 3, Message: "ERROR!!! InvalidApiKey" })).toMatch(/refusé la clé/);
    expect(explainBingError(400, { ErrorCode: 14, Message: "NotAuthorized" })).toMatch(/refuse l'accès à ce site/);
    expect(explainBingError(500, null)).toBe("Bing a répondu une erreur (HTTP 500).");
  });
});

describe("bingAdvice · robots.txt", () => {
  it("compte les adresses bloquées au dernier relevé, sans additionner les jours", () => {
    const a = bingAdvice({ ...healthy, crawl: [day("2026-12-09", { blockedByRobotsTxt: 2 }), day("2026-12-10", { blockedByRobotsTxt: 2 })] });
    expect(a.map((x) => x.title)).toEqual(["2 adresse(s) bloquée(s) par robots.txt"]);
  });
});
