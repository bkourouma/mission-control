import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTestDb, resetAuditTables, seedSite, type TestDb } from "./checks-logic-dbkit";

/** loadGscPageMetrics contre une VRAIE base SQLite temporaire. */

let t: TestDb;
let gi: typeof import("./gsc-impact");
let siteId: string;

beforeAll(async () => {
  t = await openTestDb("mc-gsc-impact-");
  gi = await import("./gsc-impact");
}, 60_000);

afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  await resetAuditTables(t);
  siteId = (await seedSite(t)).id;
});

const row = (date: string, page: string, impressions: number, clicks: number) => ({ siteId, date, page, impressions, clicks, positionSum: 0 });

describe("loadGscPageMetrics", () => {
  it("site sans données : hasData faux, cartes vides", async () => {
    const r = await gi.loadGscPageMetrics(siteId);
    expect(r).toMatchObject({ hasData: false, windowStart: null, windowEnd: null });
    expect(r.byKey.size).toBe(0);
    expect(r.urlByKey.size).toBe(0);
  });

  it("fenêtre de 28 jours finissant au dernier jour présent ; lignes hors fenêtre exclues", async () => {
    await t.db.prisma.gscPageDay.createMany({
      data: [
        row("2026-06-30", "https://exemple.com/a", 100, 10), // dernier jour
        row("2026-06-03", "https://exemple.com/a", 20, 2), // premier jour de la fenêtre (30 juin − 27 jours)
        row("2026-06-02", "https://exemple.com/a", 999, 99), // hors fenêtre
        row("2026-06-15", "https://www.exemple.com/a/", 5, 1), // variante de la même page
        row("2026-06-10", "https://exemple.com/b", 7, 0),
        row("2026-05-01", "https://exemple.com/vieille", 50, 5), // hors fenêtre : page absente
      ],
    });
    const r = await gi.loadGscPageMetrics(siteId);
    expect(r.hasData).toBe(true);
    expect(r.windowEnd).toBe("2026-06-30");
    expect(r.windowStart).toBe("2026-06-03");
    expect(r.byKey.get("exemple.com/a")).toEqual({ impressions: 125, clicks: 13 });
    expect(r.byKey.get("exemple.com/b")).toEqual({ impressions: 7, clicks: 0 });
    expect(r.byKey.has("exemple.com/vieille")).toBe(false);
    expect(r.urlByKey.get("exemple.com/a")).toBe("https://exemple.com/a");
  });

  it("données périmées : plus de 10 jours avant la date de référence -> stale, hasData faux, aucun agrégat", async () => {
    await t.db.prisma.gscPageDay.createMany({ data: [row("2026-06-30", "https://exemple.com/a", 100, 10)] });
    const vieux = await gi.loadGscPageMetrics(siteId, { referenceDate: new Date("2026-07-11T10:00:00Z") }); // 11 jours
    expect(vieux).toMatchObject({ hasData: false, stale: true, lastDay: "2026-06-30", windowStart: null, windowEnd: null });
    expect(vieux.byKey.size).toBe(0);
    const limite = await gi.loadGscPageMetrics(siteId, { referenceDate: new Date("2026-07-10T10:00:00Z") }); // 10 jours : encore bon
    expect(limite).toMatchObject({ hasData: true, stale: false, lastDay: "2026-06-30", windowEnd: "2026-06-30" });
    expect(limite.byKey.get("exemple.com/a")).toEqual({ impressions: 100, clicks: 10 });
    const sansRef = await gi.loadGscPageMetrics(siteId);
    expect(sansRef).toMatchObject({ hasData: true, stale: false });
  });

  it("loadGscMetricsForAudit : référence = fin de l'audit, sinon début, sinon mise en file", async () => {
    await t.db.prisma.gscPageDay.createMany({ data: [row("2026-06-30", "https://exemple.com/a", 100, 10)] });
    const fini = await t.db.prisma.siteAudit.create({ data: { siteId, trigger: "MANUAL", status: "SUCCESS", startedAt: new Date("2026-06-30T00:00:00Z"), finishedAt: new Date("2026-08-01T00:00:00Z") } });
    expect((await gi.loadGscMetricsForAudit(siteId, fini.id)).stale).toBe(true);
    const sansFin = await t.db.prisma.siteAudit.create({ data: { siteId, trigger: "MANUAL", status: "RUNNING", startedAt: new Date("2026-07-02T00:00:00Z") } });
    expect((await gi.loadGscMetricsForAudit(siteId, sansFin.id)).stale).toBe(false);
    expect((await gi.loadGscMetricsForAudit(siteId, "inconnu")).stale).toBe(false);
  });

  it("ne lit que les données du site demandé", async () => {
    const other = await seedSite(t, { name: "Autre", domain: "autre.com", scopeValue: "autre.com" });
    await t.db.prisma.gscPageDay.createMany({ data: [row("2026-06-30", "https://exemple.com/a", 3, 1), { ...row("2026-06-30", "https://autre.com/z", 500, 50), siteId: other.id }] });
    const r = await gi.loadGscPageMetrics(siteId);
    expect([...r.byKey.keys()]).toEqual(["exemple.com/a"]);
  });
});
