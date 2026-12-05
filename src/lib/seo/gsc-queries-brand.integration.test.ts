import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolvePeriod } from "@/lib/seo/period";
import type { BrandFilter } from "@/lib/seo/gsc-brand";

/**
 * Filtre de marque des lectures Search Console contre une VRAIE base SQLite temporaire (migrations réelles).
 * Période : 7 jours se terminant le 2026-10-12 (courant 6→12 oct., précédent 29 sept.→5 oct.).
 * HYPOTHÈSE MÉTIER : les requêtes anonymisées par Google (présentes dans GscDay seulement) ne comptent ni en marque ni en hors marque.
 */

let dir: string;
let db: typeof import("@/lib/db");
let q: typeof import("@/lib/seo/gsc-queries");
let agg: typeof import("@/lib/seo/gsc-aggregates");

const period = (compare = true) => resolvePeriod({ key: "7d", compare, today: "2026-10-12" });
const TERMS = ["alliance"];
const brand: BrandFilter = { mode: "brand", terms: TERMS };
const nonbrand: BrandFilter = { mode: "nonbrand", terms: TERMS };
const all: BrandFilter = { mode: "all", terms: TERMS };

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-gscb-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  q = await import("@/lib/seo/gsc-queries");
  agg = await import("@/lib/seo/gsc-aggregates");

  await seedSite("b", "b.com", "DOMAIN");
  await seedSite("bs", "bs.com", "SUBFOLDER", "bs.com/blog");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

type RowInput = { date: string; query: string; page: string; clicks: number; impressions: number; position: number };

async function seedSite(id: string, domain: string, scope: "DOMAIN" | "SUBFOLDER", scopeValue = domain) {
  await db.prisma.site.create({ data: { id, name: id, domain, scope, scopeValue } });
  const base = `https://${domain}`;
  const p = scope === "SUBFOLDER" ? `${base}/blog` : base;
  const rows: RowInput[] = [
    { date: "2026-10-06", query: "Alliance avis", page: `${p}/p1`, clicks: 10, impressions: 100, position: 2 },
    { date: "2026-10-07", query: "alliance", page: `${p}/p2`, clicks: 5, impressions: 50, position: 1 },
    { date: "2026-10-06", query: "seo abidjan", page: `${p}/p1`, clicks: 20, impressions: 400, position: 5 },
    { date: "2026-10-08", query: "audit", page: `${p}/p2`, clicks: 8, impressions: 80, position: 12 },
    { date: "2026-09-30", query: "alliance", page: `${p}/p1`, clicks: 4, impressions: 40, position: 1 },
    { date: "2026-09-30", query: "seo abidjan", page: `${p}/p1`, clicks: 16, impressions: 320, position: 5 },
  ];
  if (scope === "SUBFOLDER") rows.push({ date: "2026-10-06", query: "alliance hors portée", page: `${base}/other`, clicks: 99, impressions: 990, position: 1 });
  await db.prisma.gscRow.createMany({
    data: rows.map((r) => ({ siteId: id, ...r, country: "civ", device: "DESKTOP", ctr: r.clicks / r.impressions })),
  });
  // GscDay : totaux de la propriété, requêtes anonymisées comprises (50 clics courant, 25 précédent).
  await db.prisma.gscDay.createMany({
    data: [
      { date: "2026-10-06", clicks: 40, impressions: 700 },
      { date: "2026-10-07", clicks: 10, impressions: 100 },
      { date: "2026-09-30", clicks: 25, impressions: 400 },
    ].map((d) => ({ siteId: id, device: "ALL", position: 3, ctr: d.clicks / d.impressions, ...d })),
  });
}

/** Mêmes attentes avec lecture directe de GscRow puis avec les agrégats. */
async function both(check: () => Promise<void>) {
  await check();
  await agg.rebuildGscAggregates("b");
  await check();
}

describe("mode « Tout » : lectures inchangées", () => {
  it("brand all, null et absent donnent les mêmes résultats", async () => {
    const p = period();
    const base = await q.getGscDimension("b", p, "query");
    expect(await q.getGscDimension("b", p, "query", { brand: all })).toEqual(base);
    expect(await q.getGscDimension("b", p, "query", { brand: null })).toEqual(base);
    expect(base.brandRestricted).toBeUndefined();
    const ov = await q.getGscOverview("b", p);
    expect(await q.getGscOverview("b", p, { brand: all })).toEqual(ov);
    expect(ov.totals.clicks.current).toBe(50); // GscDay, anonymisées comprises
    expect(ov.brandRestricted).toBeUndefined();
    expect(await q.getGscCtrByPosition("b", p, { brand: all })).toEqual(await q.getGscCtrByPosition("b", p));
    expect(await q.getGscMovers("b", p, "page", { brand: all })).toEqual(await q.getGscMovers("b", p, "page"));
  });
});

describe("modes marque et hors marque", () => {
  it("vue d'ensemble : totaux et comparaison, sans les requêtes anonymisées", () =>
    both(async () => {
      const p = period();
      const b = await q.getGscOverview("b", p, { brand });
      expect(b.hasData).toBe(true);
      expect(b.brandRestricted).toBe(true);
      expect(b.totals.clicks).toMatchObject({ current: 15, previous: 4 });
      expect(b.totals.impressions.current).toBe(150);
      const n = await q.getGscOverview("b", p, { brand: nonbrand });
      expect(n.totals.clicks).toMatchObject({ current: 28, previous: 16 });
      // 15 + 28 = 43 < 50 : les 7 clics anonymisés ne sont dans aucun des deux.
      expect(b.totals.clicks.current! + n.totals.clicks.current!).toBe(43);
      expect(b.series.clicks.points.find((x) => x.date === "2026-10-06")?.value).toBe(10);
    }));

  it("requêtes : seules celles de marque, ou seulement les autres", () =>
    both(async () => {
      const p = period();
      const b = await q.getGscDimension("b", p, "query", { brand });
      expect(b.brandRestricted).toBe(true);
      expect(b.rows.map((r) => [r.key, r.clicks])).toEqual([["Alliance avis", 10], ["alliance", 5]]);
      const n = await q.getGscDimension("b", p, "query", { brand: nonbrand });
      expect(n.rows.map((r) => [r.key, r.clicks])).toEqual([["seo abidjan", 20], ["audit", 8]]);
      expect(n.total).toBe(2);
    }));

  it("pages : clics des seules requêtes retenues", async () => {
    const p = period();
    const b = await q.getGscDimension("b", p, "page", { brand });
    expect(b.rows.map((r) => [r.key, r.clicks])).toEqual([["https://b.com/p1", 10], ["https://b.com/p2", 5]]);
    const n = await q.getGscDimension("b", p, "page", { brand: nonbrand });
    expect(n.rows.map((r) => [r.key, r.clicks])).toEqual([["https://b.com/p1", 20], ["https://b.com/p2", 8]]);
  });

  it("CTR par position : seules les lignes retenues", async () => {
    const p = period();
    expect((await q.getGscCtrByPosition("b", p, { brand })).filter((c) => c.clicks > 0).map((c) => [c.position, c.clicks])).toEqual([[1, 5], [2, 10]]);
    expect((await q.getGscCtrByPosition("b", p, { brand: nonbrand })).filter((c) => c.clicks > 0).map((c) => [c.position, c.clicks])).toEqual([[5, 20], [12, 8]]);
  });

  it("mouvements : uniquement des requêtes du mode, brandRestricted", () =>
    both(async () => {
      const p = period();
      const m = await q.getGscMovers("b", p, "query", { brand });
      expect(m.brandRestricted).toBe(true);
      const keys = [...m.gains, ...m.losses].map((r) => r.key);
      expect(keys.length).toBeGreaterThan(0);
      expect(keys.every((k) => k.toLowerCase().includes("alliance"))).toBe(true);
      const n = await q.getGscMovers("b", p, "query", { brand: nonbrand });
      expect([...n.gains, ...n.losses].every((r) => !r.key.toLowerCase().includes("alliance"))).toBe(true);
      // Sans comparaison : ni hausses ni baisses.
      expect(await q.getGscMovers("b", period(false), "query", { brand })).toMatchObject({ gains: [], losses: [], brandRestricted: true });
    }));

  it("mode filtré sans donnée : hasData false", async () => {
    const o = await q.getGscOverview("b", period(), { brand: { mode: "brand", terms: ["zzzzz"] } });
    expect(o.hasData).toBe(false);
  });

  it("termes trop courts ou absents : marque = rien, hors marque = tout", async () => {
    const p = period();
    expect((await q.getGscDimension("b", p, "query", { brand: { mode: "brand", terms: ["ab"] } })).rows).toEqual([]);
    expect((await q.getGscDimension("b", p, "query", { brand: { mode: "nonbrand", terms: [] } })).rows).toHaveLength(4);
  });

  it("accents et casse ignorés", async () => {
    const r = await q.getGscDimension("b", period(), "query", { brand: { mode: "brand", terms: ["ALLIANCÉ"] } });
    expect(r.rows.map((x) => x.key)).toEqual(["Alliance avis", "alliance"]);
  });
});

/** Clics « Tout » déjà lus par la page (vue d'ensemble sans filtre). */
const totals = async (site: string, p: ReturnType<typeof period>) => (await q.getGscOverview(site, p)).totals.clicks;

describe("part de la marque et clics de marque par page", () => {
  it("part sur le total « Tout » (anonymisées comprises), avec variation", () =>
    both(async () => {
      const s = await q.getGscBrandShare("b", period(), TERMS, await totals("b", period()));
      expect(s).toMatchObject({ brandClicks: 15, totalClicks: 50 });
      expect(s.share).toBeCloseTo(0.3);
      expect(s.previousShare).toBeCloseTo(4 / 25);
      const noCompare = await q.getGscBrandShare("b", period(false), TERMS, await totals("b", period(false)));
      expect(noCompare.previousShare).toBeNull();
    }));

  it("aucun terme exploitable : part nulle", async () => {
    expect(await q.getGscBrandShare("b", period(), [], await totals("b", period()))).toMatchObject({ brandClicks: 0, totalClicks: 50, share: null, previousShare: null });
    expect((await q.getGscBrandShare("b", period(), ["ab"], await totals("b", period()))).share).toBeNull();
  });

  it("clics de marque par page ; page sans clic de marque absente", async () => {
    const m = await q.getGscPageBrandClicks("b", period(), TERMS, ["https://b.com/p1", "https://b.com/p2", "https://b.com/p3"]);
    expect([...m.entries()].sort()).toEqual([["https://b.com/p1", 10], ["https://b.com/p2", 5]]);
    expect((await q.getGscPageBrandClicks("b", period(), [], ["https://b.com/p1"])).size).toBe(0);
    expect((await q.getGscPageBrandClicks("b", period(), TERMS, [])).size).toBe(0);
  });
});

describe("portée restreinte (SUBFOLDER)", () => {
  it("la portée est respectée et brandRestricted s'ajoute à scopeRestricted", async () => {
    const p = period();
    const b = await q.getGscDimension("bs", p, "query", { brand });
    expect(b.scopeRestricted).toBe(true);
    expect(b.brandRestricted).toBe(true);
    expect(b.rows.map((r) => r.key)).toEqual(["Alliance avis", "alliance"]); // « alliance hors portée » exclue
    const o = await q.getGscOverview("bs", p, { brand });
    expect(o.totals.clicks.current).toBe(15);
    const s = await q.getGscBrandShare("bs", p, TERMS, await totals("bs", p));
    expect(s.brandClicks).toBe(15);
    const pages = await q.getGscPageBrandClicks("bs", p, TERMS, ["https://bs.com/blog/p1", "https://bs.com/other"]);
    expect([...pages.entries()]).toEqual([["https://bs.com/blog/p1", 10]]);
  });
});
