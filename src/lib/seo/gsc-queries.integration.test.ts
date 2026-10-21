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
let agg: typeof import("@/lib/seo/gsc-aggregates");

const TODAY = "2026-10-12";
const period = (compare = true) => resolvePeriod({ key: "7d", compare, today: TODAY });

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-gsc-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  q = await import("@/lib/seo/gsc-queries");
  agg = await import("@/lib/seo/gsc-aggregates");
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
    expect(await q.getGscMovers("nop", period(), "query")).toEqual({ dimension: "query", gains: [], losses: [], scopeRestricted: false });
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
    expect(await q.getGscMovers("mv", period(false), "query")).toEqual({ dimension: "query", gains: [], losses: [], scopeRestricted: false });
  });
});

describe("état de la collecte", () => {
  it("aucune collecte", async () => {
    await makeSite("sy0");
    expect(await q.getGscSyncState("sy0")).toEqual({ latest: null, lastSuccess: null, running: false, backfillDone: false, purging: false });
  });

  it("reprise réussie, puis nouvelle tentative, puis échec", async () => {
    await makeSite("sy1");
    const base = { siteId: "sy1", source: "GSC" as const };
    await db.prisma.seoSyncRun.create({
      data: { ...base, kind: "BACKFILL", status: "SUCCESS", rowCount: 120, rangeFrom: "2025-06-01", rangeTo: "2026-10-10", startedAt: new Date("2026-10-10T08:00:00Z"), finishedAt: new Date("2026-10-10T08:05:00Z") },
    });
    // une collecte GA4 plus récente ne doit pas compter
    await db.prisma.seoSyncRun.create({ data: { siteId: "sy1", source: "GA4", kind: "DAILY", status: "FAILED", startedAt: new Date("2026-10-12T00:00:00Z") } });
    const now = new Date("2026-10-11T08:10:00Z");
    let s = await q.getGscSyncState("sy1", now);
    expect(s).toMatchObject({ running: false, backfillDone: true });
    expect(s.latest).toMatchObject({ kind: "BACKFILL", status: "SUCCESS", rowCount: 120, rangeFrom: "2025-06-01", finishedAt: "2026-10-10T08:05:00.000Z", startedAt: "2026-10-10T08:00:00.000Z" });
    expect(s.lastSuccess?.id).toBe(s.latest?.id);

    await db.prisma.seoSyncRun.create({ data: { ...base, kind: "DAILY", status: "RETRYING", attempts: 2, error: "Quota dépassé", startedAt: new Date("2026-10-11T08:00:00Z") } });
    s = await q.getGscSyncState("sy1", now);
    expect(s.running).toBe(true);
    expect(s.latest).toMatchObject({ status: "RETRYING", attempts: 2, error: "Quota dépassé", finishedAt: null });
    expect(s.lastSuccess?.kind).toBe("BACKFILL");

    await db.prisma.seoSyncRun.updateMany({ where: { siteId: "sy1", status: "RETRYING" }, data: { status: "FAILED", attempts: 3 } });
    s = await q.getGscSyncState("sy1", now);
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

// ── Agrégats par jour ou repli sur GscRow : mêmes résultats ──────────────────

/** Arrondit tous les nombres à 9 décimales : la somme des produits par jour ne s'additionne pas dans le même ordre que celle des lignes. */
function round9<T>(value: T): T {
  return JSON.parse(JSON.stringify(value, (_k, v) => (typeof v === "number" ? Math.round(v * 1e9) / 1e9 : v)));
}

describe("agrégats par jour : mêmes résultats que le repli sur GscRow", () => {
  // Clés volontairement piégeuses : ordre binaire (majuscules avant minuscules, accents après), égalités de clics et d'impressions.
  const QUERIES = ["alpha", "Alpha", "beta", "Zèbre", "zebre", "été", "Eté", "gamma", "delta", "x", "y", "z"];
  const PAGES = ["https://eq.com/a", "https://eq.com/B", "https://eq.com/é", "https://eq.com/c?x=1"];
  const COUNTRIES = ["civ", "fra", "sen"];
  const DEVICES = ["DESKTOP", "MOBILE", "TABLET"];
  const DAYS = ["2026-09-29", "2026-10-01", "2026-10-03", "2026-10-05", "2026-10-06", "2026-10-08", "2026-10-10", "2026-10-12"];

  beforeAll(async () => {
    await makeSite("eq");
    const rows: RowInput[] = [];
    let n = 0;
    for (const date of DAYS) {
      for (let qi = 0; qi < QUERIES.length; qi++) {
        for (let k = 0; k < 2; k++) {
          n++;
          rows.push({
            date,
            query: QUERIES[qi],
            page: PAGES[(qi + k + n) % PAGES.length],
            country: COUNTRIES[(qi + k) % COUNTRIES.length],
            device: DEVICES[(qi * 2 + k) % DEVICES.length],
            clicks: (qi * 3 + k * 5 + n) % 4, // beaucoup d'égalités (0 à 3)
            impressions: qi === 11 ? 0 : 10 + ((qi * 7 + n) % 5) * 10,
            position: 1 + ((qi * 13 + n * 7) % 300) / 10,
          });
        }
      }
    }
    // Clé uniquement dans la période précédente, clé uniquement dans la courante.
    rows.push({ date: "2026-10-02", query: "seulement-avant", page: "https://eq.com/avant", clicks: 9, impressions: 30, position: 3 });
    rows.push({ date: "2026-10-09", query: "seulement-apres", page: "https://eq.com/apres", clicks: 9, impressions: 30, position: 3 });
    // Unicité (date, requête, page, pays, appareil) : on ne garde que la première occurrence.
    const seen = new Set<string>();
    const unique = rows.filter((r) => {
      const key = [r.date, r.query, r.page, r.country, r.device].join("|");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    await addRows("eq", unique);
    await addDays("eq", DAYS.flatMap((date) => DEVICES.map((device, i) => ({ date, device, clicks: 10 + i, impressions: 100 + i, position: 2 + i }))));
  });

  /** Toutes les lectures publiques sur le jeu, pour plusieurs périodes, comparaisons et limites. */
  async function snapshot() {
    const out: Record<string, unknown> = {};
    for (const compare of [true, false]) {
      const p = period(compare);
      for (const dim of ["query", "page", "country", "device"] as const) {
        for (const limit of [undefined, 1, 3, 5]) out[`dim ${dim} ${compare} ${limit}`] = await q.getGscDimension("eq", p, dim, { limit });
      }
      for (const dim of ["query", "page"] as const) {
        for (const limit of [undefined, 1, 2]) out[`movers ${dim} ${compare} ${limit}`] = await q.getGscMovers("eq", p, dim, { limit });
      }
      out[`overview ${compare}`] = await q.getGscOverview("eq", p);
      out[`ctr ${compare}`] = await q.getGscCtrByPosition("eq", p);
    }
    out["dim query 28d"] = await q.getGscDimension("eq", resolvePeriod({ key: "28d", compare: true, today: TODAY }), "query");
    return round9(out);
  }

  let viaRows: Record<string, unknown>;

  it("repli : sans agrégat, les lectures viennent de GscRow", async () => {
    viaRows = await snapshot();
    const query = viaRows["dim query true undefined"] as { rows: Array<{ key: string; clicks: number }>; total: number };
    expect(query.total).toBeGreaterThan(8);
    expect(query.rows.length).toBe(query.total);
    // égalités de clics bien présentes dans le jeu
    const clicks = query.rows.map((r) => r.clicks);
    expect(new Set(clicks).size).toBeLessThan(clicks.length);
    // les clés piégeuses sont là
    const keys = query.rows.map((r) => r.key);
    expect(keys.includes("Zèbre") && keys.includes("zebre")).toBe(true);
    // comparaison : au moins une clé avec et une sans période précédente
    const withPrev = (viaRows["dim query true undefined"] as { rows: Array<{ previous: unknown }> }).rows.map((r) => r.previous !== null);
    expect(withPrev.includes(true) && withPrev.includes(false)).toBe(true);
  });

  it("les agrégats reconstruits donnent exactement les mêmes résultats", async () => {
    await agg.rebuildGscAggregates("eq");
    expect(await snapshot()).toEqual(viaRows);
  });

  it("avec des index couvrants par clé sur de longues périodes : mêmes résultats", async () => {
    const wide = resolvePeriod({ key: "12m", compare: true, today: TODAY });
    const read = async () =>
      round9([await q.getGscDimension("eq", wide, "query"), await q.getGscDimension("eq", wide, "page"), await q.getGscMovers("eq", wide, "query"), await q.getGscMovers("eq", wide, "page")]);
    const sans = await read();
    await db.prisma.$executeRawUnsafe(`CREATE INDEX "t_cov_q" ON "GscQueryDay" ("siteId", "query", "date", "clicks", "impressions", "positionSum")`);
    await db.prisma.$executeRawUnsafe(`CREATE INDEX "t_cov_p" ON "GscPageDay" ("siteId", "page", "date", "clicks", "impressions", "positionSum")`);
    expect(await read()).toEqual(sans);
    await db.prisma.$executeRawUnsafe(`DROP INDEX "t_cov_q"`);
    await db.prisma.$executeRawUnsafe(`DROP INDEX "t_cov_p"`);
  });

  it("requête, page, pays et mouvements ne lisent plus GscRow dès que les agrégats existent", async () => {
    await db.prisma.gscRow.deleteMany({ where: { siteId: "eq" } });
    const after = await snapshot();
    for (const key of Object.keys(viaRows)) {
      // appareil et vue d'ensemble (GscDay) ne passent pas par les agrégats ; le CTR par position lit encore GscRow
      if (key.startsWith("ctr") || key.startsWith("dim device") || key.startsWith("overview")) continue;
      expect(after[key], key).toEqual(viaRows[key]);
    }
    expect(after["ctr true"]).toEqual([]);
  });
});

// ── Portée du site ───────────────────────────────────────────

describe("portée du site (SUBFOLDER et URL)", () => {
  async function makeScoped(id: string, scope: "SUBFOLDER" | "URL" | "SUBDOMAIN", scopeValue: string) {
    await db.prisma.site.create({ data: { id, name: id, domain: "sc.com", scope, scopeValue } });
  }

  beforeAll(async () => {
    // Dossier « sc.com/blog » : /blog, /blog/a, www + paramètres sont dedans ; /blogger/x et /other sont dehors.
    await makeScoped("sc", "SUBFOLDER", "sc.com/blog");
    await addRows("sc", [
      { date: "2026-10-07", query: "alpha", page: "https://sc.com/blog/a", country: "civ", device: "MOBILE", clicks: 10, impressions: 100, position: 2 },
      { date: "2026-10-08", query: "alpha", page: "https://sc.com/blog", country: "fra", device: "DESKTOP", clicks: 5, impressions: 100, position: 4 },
      { date: "2026-10-08", query: "beta", page: "https://www.sc.com/blog/b?x=1", country: "civ", device: "MOBILE", clicks: 7, impressions: 70, position: 6 },
      { date: "2026-10-09", query: "gamma", page: "https://sc.com/blogger/x", country: "civ", device: "MOBILE", clicks: 100, impressions: 1000, position: 1 },
      { date: "2026-10-09", query: "delta", page: "https://sc.com/other", country: "civ", device: "DESKTOP", clicks: 50, impressions: 500, position: 1 },
      { date: "2026-10-01", query: "alpha", page: "https://sc.com/blog/a", country: "civ", device: "MOBILE", clicks: 4, impressions: 80, position: 5 },
      { date: "2026-10-02", query: "zeta", page: "https://sc.com/blog/z", country: "civ", device: "DESKTOP", clicks: 3, impressions: 30, position: 9 },
      { date: "2026-10-02", query: "gamma", page: "https://sc.com/blogger/x", country: "civ", device: "MOBILE", clicks: 9, impressions: 90, position: 2 },
    ]);
    // GscDay (propriété entière, requêtes anonymisées comprises) : bien plus gros ; il ne doit PAS servir à un site à portée restreinte.
    await addDays("sc", [
      { date: "2026-10-07", clicks: 500, impressions: 5000, position: 3 },
      { date: "2026-10-01", clicks: 400, impressions: 4000, position: 3 },
      { date: "2026-10-07", device: "MOBILE", clicks: 999, impressions: 999, position: 1 },
    ]);

    // URL « https://su.com/blog/a » : cette page seule (avec ou sans barre finale), pas les pages en dessous.
    await makeScoped("su", "URL", "https://su.com/blog/a");
    await addRows("su", [
      { date: "2026-10-07", query: "q1", page: "https://su.com/blog/a", country: "civ", device: "MOBILE", clicks: 3, impressions: 30, position: 2 },
      { date: "2026-10-08", query: "q2", page: "https://su.com/blog/a/", country: "fra", device: "DESKTOP", clicks: 2, impressions: 20, position: 4 },
      { date: "2026-10-08", query: "q3", page: "https://su.com/blog/ab", country: "civ", device: "MOBILE", clicks: 90, impressions: 900, position: 1 },
      { date: "2026-10-08", query: "q4", page: "https://su.com/blog/a/sub", country: "civ", device: "MOBILE", clicks: 80, impressions: 800, position: 1 },
    ]);
    await addDays("su", [{ date: "2026-10-07", clicks: 1000, impressions: 10000, position: 1 }]);

    // Site SUBDOMAIN : aucun filtre.
    await makeScoped("sd", "SUBDOMAIN", "blog.sc.com");
    await addRows("sd", [
      { date: "2026-10-07", query: "m", page: "https://blog.sc.com/x", clicks: 4, impressions: 40, position: 2 },
      { date: "2026-10-07", query: "n", page: "https://autre.sc.com/y", clicks: 6, impressions: 60, position: 2 },
    ]);
  });

  /** Vérifications communes (mêmes attentes avec GscRow seul puis avec les agrégats). */
  async function checkSubfolder() {
    const p = period();
    const query = await q.getGscDimension("sc", p, "query");
    expect(query.scopeRestricted).toBe(true);
    expect(query.rows.map((r) => [r.key, r.clicks, r.impressions])).toEqual([["alpha", 15, 200], ["beta", 7, 70]]);
    expect(query.total).toBe(2);
    expect(query.rows[0].position).toBeCloseTo(3); // (2 x 100 + 4 x 100) / 200
    expect(query.rows[0].previous).toMatchObject({ clicks: 4, impressions: 80, position: 5 });
    expect(query.rows[1].previous).toBeNull();

    const pages = await q.getGscDimension("sc", p, "page");
    expect(pages.rows.map((r) => [r.key, r.clicks])).toEqual([["https://sc.com/blog/a", 10], ["https://www.sc.com/blog/b?x=1", 7], ["https://sc.com/blog", 5]]);
    expect(pages.rows[0].previous).toMatchObject({ clicks: 4 });
    expect(pages.scopeRestricted).toBe(true);

    const countries = await q.getGscDimension("sc", p, "country");
    expect(countries.rows.map((r) => [r.key, r.clicks, r.impressions])).toEqual([["civ", 17, 170], ["fra", 5, 100]]);
    expect(countries.rows[0].previous).toMatchObject({ clicks: 7, impressions: 110 });

    // appareil : GscRow filtrée (GscDay est ignoré, sa ligne MOBILE à 999 clics ne compte pas)
    const devices = await q.getGscDimension("sc", p, "device");
    expect(devices.rows.map((r) => [r.key, r.clicks])).toEqual([["MOBILE", 17], ["DESKTOP", 5]]);
    expect(devices.rows[0].previous).toMatchObject({ clicks: 4 });
    expect(devices.scopeRestricted).toBe(true);

    const mq = await q.getGscMovers("sc", p, "query");
    expect(mq.scopeRestricted).toBe(true);
    expect(mq.gains.map((g) => [g.key, g.delta])).toEqual([["alpha", 11], ["beta", 7]]);
    expect(mq.losses.map((l) => [l.key, l.delta])).toEqual([["zeta", -3]]);
    const mp = await q.getGscMovers("sc", p, "page");
    expect(mp.gains.map((g) => [g.key, g.delta])).toEqual([["https://www.sc.com/blog/b?x=1", 7], ["https://sc.com/blog/a", 6], ["https://sc.com/blog", 5]]);
    expect(mp.losses.map((l) => [l.key, l.delta])).toEqual([["https://sc.com/blog/z", -3]]);

    const ctr = await q.getGscCtrByPosition("sc", p);
    expect(ctr.map((c) => [c.position, c.clicks, c.impressions])).toEqual([[2, 10, 100], [4, 5, 100], [6, 7, 70]]);

    // vue d'ensemble : somme des pages de la portée (pas GscDay, donc sans les requêtes anonymisées)
    const o = await q.getGscOverview("sc", p);
    expect(o.scopeRestricted).toBe(true);
    expect(o.hasData).toBe(true);
    expect(o.totals.clicks).toMatchObject({ current: 22, previous: 7 });
    expect(o.totals.clicks.change).toBeCloseTo(15 / 7);
    expect(o.totals.impressions).toMatchObject({ current: 270, previous: 110 });
    expect(o.totals.position.current).toBeCloseTo((2 * 100 + 4 * 100 + 6 * 70) / 270);
    expect(o.totals.position.previous).toBeCloseTo((5 * 80 + 9 * 30) / 110);
    expect(o.series.clicks.points.map((x) => x.value)).toEqual([0, 10, 12, 0, 0, 0, 0]);
    expect(o.series.position.points[0].value).toBeNull();
    expect(o.series.position.points[1].value).toBeCloseTo(2);
    expect(o.series.clicks.previous!.map((x) => x.value)).toEqual([0, 0, 4, 3, 0, 0, 0]);
    // mêmes bornes que la propriété entière (GscDay)
    expect(o.bounds).toEqual({ earliest: "2026-10-01", latest: "2026-10-07" });
  }

  it("SUBFOLDER : repli sur GscRow pour toutes les lectures", async () => {
    await checkSubfolder();
  });

  it("SUBFOLDER : mêmes résultats avec les agrégats", async () => {
    await agg.rebuildGscAggregates("sc");
    await checkSubfolder();
  });

  async function checkUrl() {
    const p = period();
    const pages = await q.getGscDimension("su", p, "page");
    expect(pages.rows.map((r) => [r.key, r.clicks])).toEqual([["https://su.com/blog/a", 3], ["https://su.com/blog/a/", 2]]);
    const queries = await q.getGscDimension("su", p, "query");
    expect(queries.rows.map((r) => [r.key, r.clicks])).toEqual([["q1", 3], ["q2", 2]]);
    const countries = await q.getGscDimension("su", p, "country");
    expect(countries.rows.map((r) => [r.key, r.clicks])).toEqual([["civ", 3], ["fra", 2]]);
    const devices = await q.getGscDimension("su", p, "device");
    expect(devices.rows.map((r) => [r.key, r.clicks])).toEqual([["MOBILE", 3], ["DESKTOP", 2]]);
    expect((await q.getGscCtrByPosition("su", p)).map((c) => [c.position, c.clicks])).toEqual([[2, 3], [4, 2]]);
    const o = await q.getGscOverview("su", p);
    expect(o.scopeRestricted).toBe(true);
    expect(o.totals.clicks.current).toBe(5);
    expect(o.totals.impressions.current).toBe(50);
    expect(o.totals.clicks.previous).toBeNull(); // période précédente sans donnée de la page
    // sans comparaison : pas de mouvement
    expect(await q.getGscMovers("su", period(false), "query")).toEqual({ dimension: "query", gains: [], losses: [], scopeRestricted: true });
  }

  it("URL : cette page seule (repli, puis agrégats)", async () => {
    await checkUrl();
    await agg.rebuildGscAggregates("su");
    await checkUrl();
  });

  it("DOMAIN et SUBDOMAIN : aucun filtre, scopeRestricted false", async () => {
    const r = await q.getGscDimension("sd", period(), "query");
    expect(r.scopeRestricted).toBe(false);
    expect(r.rows.map((x) => x.key)).toEqual(["n", "m"]);
    expect((await q.getGscMovers("sd", period(), "query")).scopeRestricted).toBe(false);
    expect(await q.getGscScopeRestricted("sd")).toBe(false);
    expect(await q.getGscScopeRestricted("sc")).toBe(true);
    expect(await q.getGscScopeRestricted("inconnu")).toBe(false); // site inconnu : pas de filtre
    expect((await q.getGscOverview("dim", period())).scopeRestricted).toBe(false);
  });

  it("la règle fournie par l'appelant remplace la lecture du site (null = propriété entière)", async () => {
    const all = await q.getGscDimension("sc", period(), "query", { scopeRule: null });
    expect(all.scopeRestricted).toBe(false);
    expect(all.rows.map((r) => r.key)).toContain("gamma");
    expect(await q.getGscScopeRestricted("sc", { scopeRule: null })).toBe(false);
    const overviewAll = await q.getGscOverview("sc", period(), { scopeRule: null });
    expect(overviewAll.totals.clicks.current).toBe(500); // GscDay : propriété entière
  });
});

// ── Collecte vivante ou périmée ──────────────────────────────

describe("état de la collecte : running seulement si la collecte est vivante", () => {
  const NOW = new Date("2026-10-12T12:00:00Z");
  const ago = (min: number) => new Date(NOW.getTime() - min * 60_000);

  it("RUNNING sans battement ni démarrage récent : périmée, pas « en cours »", async () => {
    await makeSite("lv1");
    await db.prisma.seoSyncRun.create({ data: { siteId: "lv1", source: "GSC", kind: "DAILY", status: "RUNNING", startedAt: ago(120) } });
    const s = await q.getGscSyncState("lv1", NOW);
    expect(s.running).toBe(false);
    expect(s.latest).toMatchObject({ status: "RUNNING", heartbeatAt: null });
  });

  it("RETRYING sans battement mais démarrée il y a moins de 30 min : vivante (repli startedAt)", async () => {
    await makeSite("lv2");
    await db.prisma.seoSyncRun.create({ data: { siteId: "lv2", source: "GSC", kind: "DAILY", status: "RETRYING", startedAt: ago(10) } });
    expect((await q.getGscSyncState("lv2", NOW)).running).toBe(true);
  });

  it("longue reprise démarrée il y a 2 h mais avec battement récent : vivante, heartbeatAt exposé", async () => {
    await makeSite("lv3");
    await db.prisma.seoSyncRun.create({ data: { siteId: "lv3", source: "GSC", kind: "BACKFILL", status: "RUNNING", startedAt: ago(120), heartbeatAt: ago(5) } });
    const s = await q.getGscSyncState("lv3", NOW);
    expect(s.running).toBe(true);
    expect(s.latest?.heartbeatAt).toBe(ago(5).toISOString());
  });

  it("battement vieux de plus de 30 min : périmée ; une autre collecte vivante suffit", async () => {
    await makeSite("lv4");
    await db.prisma.seoSyncRun.create({ data: { siteId: "lv4", source: "GSC", kind: "BACKFILL", status: "RUNNING", startedAt: ago(300), heartbeatAt: ago(45) } });
    expect((await q.getGscSyncState("lv4", NOW)).running).toBe(false);
    await db.prisma.seoSyncRun.create({ data: { siteId: "lv4", source: "GSC", kind: "DAILY", status: "RUNNING", startedAt: ago(20) } });
    expect((await q.getGscSyncState("lv4", NOW)).running).toBe(true);
  });

  it("une collecte terminée n'est jamais en cours, même récente", async () => {
    await makeSite("lv5");
    await db.prisma.seoSyncRun.create({ data: { siteId: "lv5", source: "GSC", kind: "DAILY", status: "SUCCESS", startedAt: ago(1), heartbeatAt: ago(1) } });
    expect((await q.getGscSyncState("lv5", NOW)).running).toBe(false);
  });
});
