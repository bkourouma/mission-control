import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolvePeriod } from "@/lib/seo/period";

/**
 * Lectures Search Console contre une VRAIE base SQLite temporaire (migrations réelles).
 * Période de référence : 7 jours se terminant le 2026-10-12 (courant 6→12 oct., précédent 29 sept.→5 oct.).
 */

let dir: string;
let db: typeof import("@/lib/db");
let q: typeof import("@/lib/seo/gsc-queries");

const TODAY = "2026-10-12";
const period = (compare = true) => resolvePeriod({ key: "7d", compare, today: TODAY });

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-gsc-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  q = await import("@/lib/seo/gsc-queries");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

async function makeSite(id: string) {
  await db.prisma.site.create({ data: { id, name: id, domain: `${id}.com`, scopeValue: `${id}.com` } });
}

type RowInput = { date: string; query?: string; page?: string; country?: string; device?: string; clicks: number; impressions: number; position: number };
function rowData(siteId: string, r: RowInput) {
  return {
    siteId,
    date: r.date,
    query: r.query ?? "q",
    page: r.page ?? "https://x.com/",
    country: r.country ?? "civ",
    device: r.device ?? "DESKTOP",
    clicks: r.clicks,
    impressions: r.impressions,
    ctr: r.impressions ? r.clicks / r.impressions : 0,
    position: r.position,
  };
}
const addRows = (siteId: string, rows: RowInput[]) => db.prisma.gscRow.createMany({ data: rows.map((r) => rowData(siteId, r)) });
const addDays = (siteId: string, days: Array<{ date: string; clicks: number; impressions: number; position: number; device?: string }>) =>
  db.prisma.gscDay.createMany({
    data: days.map((d) => ({ siteId, date: d.date, device: d.device ?? "ALL", clicks: d.clicks, impressions: d.impressions, ctr: d.impressions ? d.clicks / d.impressions : 0, position: d.position })),
  });

describe("vue d'ensemble (GscDay)", () => {
  it("totaux, comparaison, séries, jours manquants, requêtes anonymisées", async () => {
    await makeSite("ov");
    // GscDay (ALL) : 6 et 8 oct. dans le courant, 30 sept. dans le précédent.
    await addDays("ov", [
      { date: "2026-10-06", clicks: 10, impressions: 100, position: 2 },
      { date: "2026-10-08", clicks: 30, impressions: 300, position: 6 },
      { date: "2026-09-30", clicks: 20, impressions: 400, position: 4 },
      { date: "2026-10-06", device: "MOBILE", clicks: 999, impressions: 999, position: 1 }, // ignoré : pas ALL
    ]);
    // GscRow bien inférieur à GscDay (requêtes anonymisées) : l'overview doit suivre GscDay.
    await addRows("ov", [{ date: "2026-10-06", clicks: 1, impressions: 10, position: 1 }]);

    const o = await q.getGscOverview("ov", period());
    expect(o.hasData).toBe(true);
    expect(o.bounds).toEqual({ earliest: "2026-09-30", latest: "2026-10-08" });
    expect(o.totals.clicks).toEqual({ current: 40, previous: 20, change: 1 });
    expect(o.totals.impressions).toMatchObject({ current: 400, previous: 400, change: 0 });
    expect(o.totals.ctr.current).toBeCloseTo(0.1);
    expect(o.totals.ctr.previous).toBeCloseTo(0.05);
    expect(o.totals.position).toEqual({ current: 5, previous: 4, change: 1 }); // différence absolue, pas relative

    const clicks = o.series.clicks;
    expect(clicks.points).toHaveLength(7);
    expect(clicks.points.map((p) => p.value)).toEqual([10, 0, 30, 0, 0, 0, 0]);
    expect(clicks.points[0].date).toBe("2026-10-06");
    expect(clicks.previous).toHaveLength(7);
    expect(clicks.previous![1]).toEqual({ date: "2026-09-30", value: 20 });
    expect(o.series.position.points.map((p) => p.value)).toEqual([2, null, 6, null, null, null, null]);
    expect(o.series.ctr.points[1].value).toBeNull();
    expect(o.series.position.previous!.filter((p) => p.value !== null)).toHaveLength(1);
  });

  it("sans comparaison : previous null et pas de série précédente", async () => {
    const o = await q.getGscOverview("ov", period(false));
    expect(o.totals.clicks).toEqual({ current: 40, previous: null, change: null });
    expect(o.series.clicks.previous).toBeUndefined();
  });

  it("comparaison sans aucune donnée précédente : previous et change null pour toutes les métriques", async () => {
    await makeSite("noprev");
    await addDays("noprev", [{ date: "2026-10-09", clicks: 10, impressions: 100, position: 2 }]);
    const o = await q.getGscOverview("noprev", period());
    expect(o.hasData).toBe(true);
    for (const m of ["clicks", "impressions", "ctr", "position"] as const) expect(o.totals[m]).toMatchObject({ previous: null, change: null });
    expect(o.totals.clicks.current).toBe(10);
  });

  it("ne lit pas GscRow : GscDay sans GscRow donne les bons totaux", async () => {
    await makeSite("dayonly");
    await addDays("dayonly", [{ date: "2026-10-10", clicks: 7, impressions: 70, position: 3 }]);
    const o = await q.getGscOverview("dayonly", period());
    expect(o.hasData).toBe(true);
    expect(o.totals.clicks.current).toBe(7);
  });

  it("ne lit pas GscRow : GscRow sans GscDay donne hasData = false", async () => {
    await makeSite("rowonly");
    await addRows("rowonly", [{ date: "2026-10-10", clicks: 7, impressions: 70, position: 3 }]);
    const o = await q.getGscOverview("rowonly", period());
    expect(o.hasData).toBe(false);
    expect(o.totals.clicks).toEqual({ current: 0, previous: null, change: null });
    expect(o.totals.ctr.current).toBeNull(); // aucune impression : pas de CTR
    expect(o.totals.position.current).toBeNull();
    expect(o.bounds).toEqual({ earliest: null, latest: null });
  });

  it("getGscBounds sans donnée", async () => {
    await makeSite("vide");
    expect(await q.getGscBounds("vide")).toEqual({ earliest: null, latest: null });
  });
});

describe("tableaux par dimension (GscRow)", () => {
  beforeAll(async () => {
    await makeSite("dim");
    // GscDay par appareil (la dimension « device » lit GscDay) : courant et précédent
    await addDays("dim", [
      { date: "2026-10-06", device: "MOBILE", clicks: 10, impressions: 100, position: 2 },
      { date: "2026-10-07", device: "MOBILE", clicks: 30, impressions: 300, position: 6 },
      { date: "2026-10-07", device: "DESKTOP", clicks: 40, impressions: 1000, position: 10 },
      { date: "2026-10-08", device: "DESKTOP", clicks: 40, impressions: 500, position: 1 },
      { date: "2026-09-30", device: "MOBILE", clicks: 20, impressions: 400, position: 4 },
      { date: "2026-10-06", device: "ALL", clicks: 500, impressions: 5000, position: 1 }, // ignoré : pas un appareil
      { date: "2026-08-01", device: "TABLET", clicks: 9, impressions: 90, position: 1 }, // hors périodes
    ]);
    await addRows("dim", [
      // courant
      { date: "2026-10-06", query: "alpha", page: "https://x.com/a", country: "civ", device: "MOBILE", clicks: 10, impressions: 100, position: 2 },
      { date: "2026-10-07", query: "alpha", page: "https://x.com/a", country: "civ", device: "MOBILE", clicks: 30, impressions: 300, position: 6 },
      { date: "2026-10-07", query: "beta", page: "https://x.com/b", country: "fra", device: "DESKTOP", clicks: 40, impressions: 1000, position: 10 },
      { date: "2026-10-08", query: "gamma", page: "https://x.com/b", country: "civ", device: "DESKTOP", clicks: 40, impressions: 500, position: 1 },
      // précédent
      { date: "2026-09-30", query: "alpha", page: "https://x.com/a", country: "civ", device: "MOBILE", clicks: 20, impressions: 400, position: 4 },
      { date: "2026-10-01", query: "delta", page: "https://x.com/d", country: "civ", device: "DESKTOP", clicks: 15, impressions: 150, position: 8 },
      // hors des deux périodes
      { date: "2026-08-01", query: "ancien", clicks: 500, impressions: 5000, position: 1 },
    ]);
  });

  it("par requête : tri clics puis impressions, position pondérée, variations", async () => {
    const r = await q.getGscDimension("dim", period(), "query");
    expect(r.dimension).toBe("query");
    expect(r.total).toBe(3);
    expect(r.truncated).toBe(false);
    // 40 clics chacun : beta (1000 impressions), gamma (500), alpha (400)
    expect(r.rows.map((x) => x.key)).toEqual(["beta", "gamma", "alpha"]);
    const alpha = r.rows.find((x) => x.key === "alpha")!;
    expect(alpha).toMatchObject({ clicks: 40, impressions: 400 });
    expect(alpha.ctr).toBeCloseTo(0.1);
    expect(alpha.position).toBeCloseTo(5); // (2 x 100 + 6 x 300) / 400 = 5
    expect(alpha.previous).toMatchObject({ clicks: 20, impressions: 400, position: 4 });
    expect(alpha.clicksChange).toBeCloseTo(1);
    expect(alpha.impressionsChange).toBeCloseTo(0);
    expect(alpha.ctrChange).toBeCloseTo(1); // 0,1 contre 0,05
    expect(alpha.positionDiff).toBeCloseTo(1);
    const beta = r.rows[0];
    expect(beta.previous).toBeNull();
    expect(beta.clicksChange).toBeNull();
    expect(beta.positionDiff).toBeNull();
    expect(typeof beta.clicks).toBe("number");
  });

  it("sans comparaison : previous null partout", async () => {
    const r = await q.getGscDimension("dim", period(false), "query");
    expect(r.rows.every((x) => x.previous === null && x.clicksChange === null)).toBe(true);
  });

  it("par page, pays et appareil", async () => {
    const pages = await q.getGscDimension("dim", period(), "page");
    expect(pages.rows.map((x) => [x.key, x.clicks])).toEqual([["https://x.com/b", 80], ["https://x.com/a", 40]]);
    const countries = await q.getGscDimension("dim", period(), "country");
    expect(countries.rows.map((x) => [x.key, x.clicks])).toEqual([["civ", 80], ["fra", 40]]);
    const devices = await q.getGscDimension("dim", period(), "device");
    expect(devices.rows.map((x) => [x.key, x.clicks])).toEqual([["DESKTOP", 80], ["MOBILE", 40]]);
    expect(devices.total).toBe(2);
    expect(devices.rows[1].previous).toMatchObject({ clicks: 20 });
    expect(devices.rows[1].position).toBeCloseTo(5); // pondérée par les impressions
    expect(devices.rows[0].position).toBeCloseTo((10 * 1000 + 1 * 500) / 1500);
    expect(devices.rows[0].previous).toBeNull();
  });

  it("comparaison demandée mais période précédente sans donnée : previous null, movers vides", async () => {
    await makeSite("nop");
    await addRows("nop", [{ date: "2026-10-08", query: "seule", clicks: 4, impressions: 40, position: 3 }]);
    const r = await q.getGscDimension("nop", period(), "query");
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ previous: null, clicksChange: null, positionDiff: null });
    expect(await q.getGscMovers("nop", period(), "query")).toEqual({ dimension: "query", gains: [], losses: [] });
  });

  it("clé sans impression sur la période courante : exclue du tableau et du total", async () => {
    await makeSite("zero");
    await addRows("zero", [
      { date: "2026-10-06", query: "vue", clicks: 1, impressions: 5, position: 2 },
      { date: "2026-10-06", query: "muette", clicks: 0, impressions: 0, position: 2 },
      { date: "2026-10-01", query: "ancienne", clicks: 3, impressions: 9, position: 2 },
    ]);
    const r = await q.getGscDimension("zero", period(), "query");
    expect(r.rows.map((x) => x.key)).toEqual(["vue"]);
    expect(r.total).toBe(1);
  });

  it("limite : truncated et total = clés distinctes", async () => {
    const r = await q.getGscDimension("dim", period(), "query", { limit: 2 });
    expect(r.rows).toHaveLength(2);
    expect(r.total).toBe(3);
    expect(r.truncated).toBe(true);
  });

  it("une requête avec apostrophe ou guillemet est gérée (paramètres liés)", async () => {
    await makeSite("quote");
    const query = "l'ecole \"x\"";
    await addRows("quote", [
      { date: "2026-10-06", query, clicks: 1, impressions: 2, position: 3 },
      { date: "2026-10-01", query, clicks: 1, impressions: 2, position: 3 },
    ]);
    const r = await q.getGscDimension("quote", period(), "query");
    expect(r.rows[0].key).toBe(query);
    expect(r.rows[0].previous).not.toBeNull();
  });
});

describe("CTR par position", () => {
  it("regroupe par position arrondie, 20 et plus, ignore les positions sans impression", async () => {
    await makeSite("ctr");
    await addRows("ctr", [
      { date: "2026-10-06", query: "a", clicks: 10, impressions: 100, position: 1.2 },
      { date: "2026-10-07", query: "b", clicks: 20, impressions: 100, position: 0.8 },
      { date: "2026-10-07", query: "c", clicks: 1, impressions: 100, position: 3.4 },
      { date: "2026-10-08", query: "d", clicks: 0, impressions: 50, position: 35 },
      { date: "2026-10-08", query: "e", clicks: 1, impressions: 50, position: 20.2 },
      { date: "2026-10-08", query: "f", clicks: 0, impressions: 0, position: 7 },
      { date: "2026-09-30", query: "g", clicks: 99, impressions: 99, position: 2 }, // hors période courante
    ]);
    const pts = await q.getGscCtrByPosition("ctr", period());
    expect(pts.map((p) => p.position)).toEqual([1, 3, 20]);
    expect(pts[0]).toMatchObject({ clicks: 30, impressions: 200 });
    expect(pts[0].ctr).toBeCloseTo(0.15);
    expect(pts[2]).toMatchObject({ clicks: 1, impressions: 100 });
    expect(await q.getGscCtrByPosition("vide", period())).toEqual([]);
  });
});

describe("movers", () => {
  beforeAll(async () => {
    await makeSite("mv");
    await addRows("mv", [
      { date: "2026-10-06", query: "monte", page: "p1", clicks: 50, impressions: 500, position: 3 },
      { date: "2026-09-30", query: "monte", page: "p1", clicks: 20, impressions: 400, position: 5 },
      { date: "2026-10-06", query: "descend", page: "p2", clicks: 5, impressions: 100, position: 9 },
      { date: "2026-09-30", query: "descend", page: "p2", clicks: 35, impressions: 300, position: 4 },
      { date: "2026-10-07", query: "nouveau", page: "p3", clicks: 8, impressions: 80, position: 7 },
      { date: "2026-10-01", query: "disparu", page: "p4", clicks: 12, impressions: 90, position: 6 },
      { date: "2026-10-07", query: "stable", page: "p5", clicks: 4, impressions: 40, position: 6 },
      { date: "2026-10-02", query: "stable", page: "p5", clicks: 4, impressions: 40, position: 6 },
    ]);
  });

  it("gains et pertes, clés d'une seule période", async () => {
    const m = await q.getGscMovers("mv", period(), "query");
    expect(m.dimension).toBe("query");
    expect(m.gains.map((g) => g.key)).toEqual(["monte", "nouveau"]);
    expect(m.gains[0]).toMatchObject({ clicks: 50, previousClicks: 20, delta: 30, impressions: 500, position: 3 });
    expect(m.gains[0].change).toBeCloseTo(1.5);
    expect(m.gains[1]).toMatchObject({ previousClicks: 0, change: null });
    expect(m.losses.map((l) => l.key)).toEqual(["descend", "disparu"]);
    expect(m.losses[0].delta).toBe(-30);
    expect(m.losses[1]).toMatchObject({ clicks: 0, previousClicks: 12, delta: -12 });
  });

  it("par page et avec limite", async () => {
    const m = await q.getGscMovers("mv", period(), "page", { limit: 1 });
    expect(m.gains.map((g) => g.key)).toEqual(["p1"]);
    expect(m.losses.map((l) => l.key)).toEqual(["p2"]);
  });

  it("sans comparaison : vides", async () => {
    expect(await q.getGscMovers("mv", period(false), "query")).toEqual({ dimension: "query", gains: [], losses: [] });
  });
});

describe("état de la collecte", () => {
  it("aucune collecte", async () => {
    await makeSite("sy0");
    expect(await q.getGscSyncState("sy0")).toEqual({ latest: null, lastSuccess: null, running: false, backfillDone: false });
  });

  it("reprise réussie, puis nouvelle tentative, puis échec", async () => {
    await makeSite("sy1");
    const base = { siteId: "sy1", source: "GSC" as const };
    await db.prisma.seoSyncRun.create({
      data: { ...base, kind: "BACKFILL", status: "SUCCESS", rowCount: 120, rangeFrom: "2025-06-01", rangeTo: "2026-10-10", startedAt: new Date("2026-10-10T08:00:00Z"), finishedAt: new Date("2026-10-10T08:05:00Z") },
    });
    // une collecte GA4 plus récente ne doit pas compter
    await db.prisma.seoSyncRun.create({ data: { siteId: "sy1", source: "GA4", kind: "DAILY", status: "FAILED", startedAt: new Date("2026-10-12T00:00:00Z") } });
    let s = await q.getGscSyncState("sy1");
    expect(s).toMatchObject({ running: false, backfillDone: true });
    expect(s.latest).toMatchObject({ kind: "BACKFILL", status: "SUCCESS", rowCount: 120, rangeFrom: "2025-06-01", finishedAt: "2026-10-10T08:05:00.000Z", startedAt: "2026-10-10T08:00:00.000Z" });
    expect(s.lastSuccess?.id).toBe(s.latest?.id);

    await db.prisma.seoSyncRun.create({ data: { ...base, kind: "DAILY", status: "RETRYING", attempts: 2, error: "Quota dépassé", startedAt: new Date("2026-10-11T08:00:00Z") } });
    s = await q.getGscSyncState("sy1");
    expect(s.running).toBe(true);
    expect(s.latest).toMatchObject({ status: "RETRYING", attempts: 2, error: "Quota dépassé", finishedAt: null });
    expect(s.lastSuccess?.kind).toBe("BACKFILL");

    await db.prisma.seoSyncRun.updateMany({ where: { siteId: "sy1", status: "RETRYING" }, data: { status: "FAILED", attempts: 3 } });
    s = await q.getGscSyncState("sy1");
    expect(s).toMatchObject({ running: false, backfillDone: true });
    expect(s.latest?.status).toBe("FAILED");
  });

  it("une collecte DAILY réussie ne vaut pas reprise de l'historique", async () => {
    await makeSite("sy2");
    await db.prisma.seoSyncRun.create({ data: { siteId: "sy2", source: "GSC", kind: "DAILY", status: "SUCCESS" } });
    await db.prisma.seoSyncRun.create({ data: { siteId: "sy2", source: "GSC", kind: "BACKFILL", status: "RUNNING" } });
    const s = await q.getGscSyncState("sy2");
    expect(s).toMatchObject({ backfillDone: false, running: true });
    expect(s.lastSuccess?.kind).toBe("DAILY");
  });
});
