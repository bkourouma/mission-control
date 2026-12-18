import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { BingClient } from "@/lib/bing/client";
import { HttpError } from "@/lib/http";
import { openTestDb, seedSite, type TestDb } from "../audit/checks-logic-dbkit";

/**
 * Collecte Bing de bout en bout contre une base SQLite temporaire, puis lecture pour l'écran. AUCUN appel réseau : le client Bing est simulé.
 */

let t: TestDb;
let sync: typeof import("./sync");
let read: typeof import("./read");

beforeAll(async () => {
  process.env.BING_WEBMASTER_API_KEY = "cle-de-test";
  t = await openTestDb("mc-bing-");
  sync = await import("./sync");
  read = await import("./read");
}, 60_000);

afterAll(async () => {
  await t?.close();
});

const prisma = () => t.db.prisma;

beforeEach(async () => {
  await prisma().site.deleteMany();
});

// 2026-12-10 et 2026-12-11 à minuit du Pacifique (08:00 UTC en hiver).
const D10 = "/Date(1796889600000-0800)/";
const D11 = "/Date(1796976000000-0800)/";

function fakeClient(over: Record<string, unknown> = {}, calls: string[] = []): BingClient {
  const answers: Record<string, unknown> = {
    GetUserSites: [{ Url: "https://www.exemple.com/", IsVerified: true }],
    GetRankAndTrafficStats: [
      { Date: D10, Clicks: 4, Impressions: 100 },
      { Date: D11, Clicks: 6, Impressions: 150 },
    ],
    GetQueryStats: [{ Date: D11, Query: "cabinet conseil abidjan", Clicks: 3, Impressions: 80, AvgClickPosition: 4, AvgImpressionPosition: 6 }],
    GetPageStats: [{ Date: D11, Query: "https://www.exemple.com/services", Clicks: 5, Impressions: 120, AvgClickPosition: 3, AvgImpressionPosition: 4 }],
    GetCrawlStats: [{ Date: D11, CrawledPages: 20, CrawlErrors: 2, InIndex: 42, InLinks: 7, Code4xx: 2 }],
    GetCrawlIssues: [{ Url: "https://www.exemple.com/ancienne", HttpCode: 404, Issues: 4, InLinks: 3 }],
    GetFeeds: [],
    GetUrlSubmissionQuota: { DailyQuota: 100, MonthlyQuota: 2800 },
    ...over,
  };
  return {
    async get<T>(method: string, params?: Record<string, string>) {
      calls.push(`${method}${params?.siteUrl ? ` ${params.siteUrl}` : ""}`);
      const a = answers[method];
      if (a instanceof Error) throw a;
      return a as T;
    },
  };
}

describe("syncBingSite", () => {
  it("collecte, stocke et produit la vue de l'écran avec ses conseils", async () => {
    const site = await seedSite(t);
    const calls: string[] = [];
    const r = await sync.syncBingSite(site.id, fakeClient({}, calls), new Date("2026-12-12T10:00:00Z"));
    expect(r).toMatchObject({ status: "ok", siteUrl: "https://www.exemple.com/" });
    expect(calls).toContain("GetQueryStats https://www.exemple.com/");

    const v = await read.getBingSiteView(site.id, 7);
    expect(v.configured).toBe(true);
    expect(v.state.status).toBe("ok");
    expect(v.period?.current).toEqual({ from: "2026-12-05", to: "2026-12-11" });
    expect(v.totals).toEqual({ clicks: 10, impressions: 250, ctr: 0.04 });
    expect(v.queries).toEqual([{ key: "cabinet conseil abidjan", clicks: 3, impressions: 80, ctr: 3 / 80, position: 6 }]);
    expect(v.pages[0].key).toBe("https://www.exemple.com/services");
    expect(v.crawlLatest).toMatchObject({ date: "2026-12-11", inIndex: 42, code4xx: 2 });
    expect(v.issues).toEqual([{ url: "https://www.exemple.com/ancienne", httpCode: 404, labels: ["Page introuvable ou refusée (4xx)"], inLinks: 3 }]);
    expect(v.quota).toEqual({ daily: 100, monthly: 2800 });
    // Pas de sitemap, pas d'IndexNow, des 4xx : trois points importants ; la requête en 6e place est « à portée ».
    expect(v.advice.map((a) => a.id)).toEqual(["no-sitemap", "indexnow", "4xx", "striking"]);
  });

  it("site relié mais encore sans chiffres : la vue garde les conseils sitemap et IndexNow", async () => {
    const site = await seedSite(t);
    const empty = { GetRankAndTrafficStats: [], GetQueryStats: [], GetPageStats: [], GetCrawlStats: [], GetCrawlIssues: [] };
    await expect(sync.syncBingSite(site.id, fakeClient(empty))).resolves.toMatchObject({ status: "ok" });
    const v = await read.getBingSiteView(site.id, 28);
    expect(v.period).toBeNull();
    expect(v.crawlSeries).toEqual([]);
    expect(v.advice.map((a) => a.id)).toEqual(["no-sitemap", "indexnow"]);
  });

  it("une seconde collecte remplace les mêmes jours sans doublon", async () => {
    const site = await seedSite(t);
    await sync.syncBingSite(site.id, fakeClient(), new Date("2026-12-12T10:00:00Z"));
    await sync.syncBingSite(site.id, fakeClient({ GetRankAndTrafficStats: [{ Date: D11, Clicks: 9, Impressions: 150 }] }), new Date("2026-12-13T10:00:00Z"));
    const days = await prisma().bingTrafficDay.findMany({ where: { siteId: site.id }, orderBy: { date: "asc" } });
    expect(days.map((d) => [d.date, d.clicks])).toEqual([
      ["2026-12-10", 4],
      ["2026-12-11", 9],
    ]);
    expect(await prisma().bingCrawlIssue.count({ where: { siteId: site.id } })).toBe(1);
  });

  it("site absent du compte Bing : état « no-site » avec les sites visibles", async () => {
    const site = await seedSite(t, { domain: "inconnu.ci", scopeValue: "inconnu.ci" });
    const r = await sync.syncBingSite(site.id, fakeClient());
    expect(r.status).toBe("no-site");
    const v = await read.getBingSiteView(site.id, 28);
    expect(v.state).toMatchObject({ status: "no-site", visibleSites: ["https://www.exemple.com/"] });
  });

  it("erreur Bing : état « error » avec le message en français, et la collecte suivante repart", async () => {
    const site = await seedSite(t);
    await expect(sync.syncBingSite(site.id, fakeClient({ GetCrawlStats: new HttpError(502, "Bing a refusé la clé d'API.") }))).rejects.toThrow("Bing a refusé la clé d'API.");
    expect((await read.getBingSiteView(site.id, 28)).state).toMatchObject({ status: "error", error: "Bing a refusé la clé d'API." });
    await expect(sync.syncBingSite(site.id, fakeClient())).resolves.toMatchObject({ status: "ok" });
  });

  it("refuse un site archivé et l'absence de clé", async () => {
    const archived = await seedSite(t, { archivedAt: new Date() });
    await expect(sync.syncBingSite(archived.id, fakeClient())).rejects.toMatchObject({ status: 409 });
    const site = await seedSite(t);
    await expect(sync.syncBingSite(site.id, null)).rejects.toMatchObject({ status: 503 });
  });

  it("passage du worker : ne recollecte pas un site frais, collecte les autres, compte les échecs", async () => {
    const fresh = await seedSite(t, { name: "A" });
    await sync.syncBingSite(fresh.id, fakeClient(), new Date("2026-12-12T10:00:00Z"));
    await seedSite(t, { name: "B" });
    await seedSite(t, { name: "C", archivedAt: new Date() });
    const calls: string[] = [];
    const r = await sync.runBingImports(fakeClient({}, calls), new Date("2026-12-12T12:00:00Z"));
    expect(r.sites).toBe(1); // B seulement (A est frais, C archivé)
    expect(r.failures).toBe(0);
    expect(calls.filter((c) => c === "GetUserSites")).toHaveLength(1);

    const all = await read.getBingAllSites(7);
    expect(all.sites.map((s) => s.name)).toEqual(["A", "B"]);
    expect(all.sites[0]).toMatchObject({ totals: { clicks: 10 }, inIndex: 42, important: 3, urgent: 0 });
  });
});
