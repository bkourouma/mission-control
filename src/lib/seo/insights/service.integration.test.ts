import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTestDb, seedSite, type TestDb } from "@/lib/seo/audit/checks-logic-dbkit";
import { insightWindows } from "./windows";
import { locationCodeForCountry } from "@/lib/dataforseo/locations";

/** computeInsights sur une base SQLite réelle : le dernier jour importé borne les fenêtres de comparaison. */

let t: TestDb;
let computeInsights: typeof import("./service").computeInsights;

beforeAll(async () => {
  t = await openTestDb("mc-insights-service-");
  computeInsights = (await import("./service")).computeInsights;
}, 60_000);
afterAll(async () => {
  await t?.close();
});
beforeEach(async () => {
  const p = t.db.prisma;
  await p.gscQueryDay.deleteMany();
  await p.gscPageDay.deleteMany();
  await p.gscDay.deleteMany();
  await p.siteAudit.deleteMany();
  await p.seoRankCheck.deleteMany();
  await p.seoKeyword.deleteMany();
  await p.site.deleteMany();
});

const NOW = new Date("2026-12-05T12:00:00Z");

describe("computeInsights : dernier jour importé", () => {
  it("un jour livré après le dernier jour importé n'entre pas dans les fenêtres", async () => {
    const site = await seedSite(t, { name: "ImmoTopia", gscProperty: "sc-domain:immotopia.cloud", ga4PropertyId: "1", umamiWebsiteId: "u1" });
    const theoretical = insightWindows(NOW);
    const latest = "2026-11-30";
    const w = insightWindows(NOW, latest);
    expect(w.current.to).toBe(latest);
    const p = t.db.prisma;
    await p.gscQueryDay.createMany({
      data: [
        { siteId: site.id, date: w.previous.from, query: "immotopia connexion", clicks: 400, impressions: 900, positionSum: 900 },
        // Dans la fenêtre théorique seulement : sans le dernier jour importé, ce clic compterait.
        { siteId: site.id, date: theoretical.current.to, query: "immotopia connexion", clicks: 9999, impressions: 10, positionSum: 10 },
        { siteId: site.id, date: w.current.from, query: "immotopia connexion", clicks: 40, impressions: 800, positionSum: 800 },
      ],
    });
    const withLatest = await computeInsights(site.id, NOW, { latest });
    expect(withLatest.find((i) => i.id === "brand-clicks-drop")?.title).toContain("(400 → 40)");
    const withoutLatest = await computeInsights(site.id, NOW);
    expect(withoutLatest.find((i) => i.id === "brand-clicks-drop")).toBeUndefined();
  });
});

describe("sorties du top 10 des mots-clés suivis", () => {
  it("un relevé qui n'a pas lu assez loin n'est pas une sortie du classement", async () => {
    const site = await seedSite(t, { name: "Exemple" });
    const p = t.db.prisma;
    const locationCode = locationCodeForCountry(site.country) ?? 0;
    for (const [query, depthRead] of [["tronque", 30], ["mesure", null]] as const) {
      const k = await p.seoKeyword.create({ data: { siteId: site.id, seoSiteId: site.id, siteDomain: "exemple.com", query, status: "TRACKED" } });
      for (const [weekStart, position] of [["2026-11-23", 4], ["2026-11-30", null]] as const) {
        await p.seoRankCheck.create({
          data: { siteId: site.id, keywordId: k.id, device: "mobile", locationCode, languageCode: "fr", weekStart, position, depthRead: position === null ? depthRead : null, results: '[[1,"autre.com"]]' },
        });
      }
    }
    const { loadKeywordExits } = await import("./loader");
    expect((await loadKeywordExits(site.id)).map((e) => e.query)).toEqual(["mesure"]);
  });
});
