import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ga4EndNote, gscEndNote } from "@/components/seo/trafic/format";
import { dataEndNote, resolveDataPeriod } from "@/lib/seo/data-end";
import { eachDay, GSC_LAG_DAYS, todayIso } from "@/lib/seo/period";

/** Fin de période ramenée au dernier jour importé, contre une VRAIE base SQLite temporaire. */

vi.mock("@/lib/env", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/env")>();
  return { ...original, getEnv: () => ({ ...original.getEnv(), GSC_CREDENTIALS: "cle-factice" }) };
});

let dir: string;
let db: typeof import("@/lib/db");
let traffic: typeof import("@/lib/seo/traffic");

// Aujourd'hui = 20 oct. 2026 : fin théorique 18 oct.
const NOW = new Date("2026-10-20T10:00:00Z");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-trafic-end-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  traffic = await import("@/lib/seo/traffic");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

async function makeSite(id: string, gscUntil: string | null, ga4Until: string | null, skip: string[] = []) {
  await db.prisma.site.create({ data: { id, name: id, domain: "exemple.com", scopeValue: "exemple.com", gscProperty: "sc-domain:exemple.com", ga4PropertyId: "1" } });
  const days = (to: string) => eachDay({ from: "2026-09-01", to }).filter((d) => !skip.includes(d));
  if (gscUntil) {
    await db.prisma.gscDay.createMany({ data: days(gscUntil).map((date) => ({ siteId: id, date, device: "ALL", clicks: 10, impressions: 100, ctr: 0.1, position: 3 })) });
  }
  if (ga4Until) {
    await db.prisma.ga4DailyPage.createMany({ data: days(ga4Until).map((date) => ({ siteId: id, date, landingPage: "/", sessions: 5, conversions: 1 })) });
  }
}

describe("fin de période et dernier jour importé", () => {
  it("Search Console jusqu'à J-3 : la période finit à J-3, deux fenêtres complètes de même longueur", async () => {
    await makeSite("gsc-j3", "2026-10-17", "2026-10-17", ["2026-10-13"]);
    const { period, dataEnd, source } = await traffic.resolveTrafficPeriodWithEnd("gsc-j3", { key: "7d", compare: true }, NOW);
    expect(period.current).toEqual({ from: "2026-10-11", to: "2026-10-17" });
    expect(period.previous).toEqual({ from: "2026-10-04", to: "2026-10-10" });
    expect(dataEnd).toMatchObject({ capped: true, cappedDays: 1, latest: "2026-10-17" });
    expect(source).toBe("GSC");
    expect((await traffic.resolveTrafficPeriod("gsc-j3", { key: "7d", compare: true }, NOW)).current.to).toBe("2026-10-17");

    const r = (await traffic.loadTrafficReport("gsc-j3", period, { now: NOW }))!;
    expect(r.trends.clicks!.points).toHaveLength(7);
    expect(r.trends.clicks!.points.at(-1)).toEqual({ date: "2026-10-17", value: 10 });
    expect(r.trends.clicks!.points.find((p) => p.date === "2026-10-13")!.value).toBe(0); // vrai 0 au milieu
    expect(r.trends.clicks!.previous).toHaveLength(7);
    expect(r.kpis.clicks).toMatchObject({ current: 60, previous: 70 });
    expect(r.lastDays).toEqual({ clicks: "2026-10-17", ga4: "2026-10-17" });
  });

  it("GA4 s'arrête avant la fin : série tronquée, variation retirée, clics inchangés", async () => {
    await makeSite("ga4-court", "2026-10-17", "2026-10-15");
    const period = (await traffic.resolveTrafficPeriodWithEnd("ga4-court", { key: "7d", compare: true }, NOW)).period;
    expect(period.current.to).toBe("2026-10-17");
    const r = (await traffic.loadTrafficReport("ga4-court", period, { now: NOW }))!;
    expect(r.trends.sessions!.points.at(-1)).toEqual({ date: "2026-10-15", value: 5 });
    expect(r.trends.sessions!.points).toHaveLength(5);
    expect(r.trends.conversions!.points).toHaveLength(5);
    expect(r.kpis.sessions).toEqual({ current: 25, previous: null, change: null });
    expect(r.kpis.conversions).toEqual({ current: 5, previous: null, change: null });
    expect(r.kpis.conversionRate!.change).toBeNull();
    expect(r.trends.clicks!.points).toHaveLength(7);
    expect(r.kpis.clicks!.change).toBe(0);
    expect(r.lastDays).toEqual({ clicks: "2026-10-17", ga4: "2026-10-15" });
  });

  it("période venue d'ailleurs (fin 18 oct.) : Search Console tronquée à son dernier jour, sans variation", async () => {
    const period = { key: "7d" as const, current: { from: "2026-10-12", to: "2026-10-18" }, previous: { from: "2026-10-05", to: "2026-10-11" }, days: 7, compare: true };
    const r = (await traffic.loadTrafficReport("gsc-j3", period, { now: NOW }))!;
    expect(r.trends.clicks!.points.at(-1)!.date).toBe("2026-10-17");
    expect(r.kpis.clicks).toEqual({ current: 50, previous: null, change: null });
  });

  it("sans Search Console : la fin suit GA4 ; sans aucune donnée : inchangée", async () => {
    await makeSite("ga4-seul", null, "2026-10-16");
    const a = await traffic.resolveTrafficPeriodWithEnd("ga4-seul", { key: "7d", compare: false }, NOW);
    expect(a.period.current.to).toBe("2026-10-16");
    expect(a.source).toBe("GA4");
    await db.prisma.site.create({ data: { id: "vide", name: "vide", domain: "exemple.com", scopeValue: "exemple.com" } });
    const b = await traffic.resolveTrafficPeriodWithEnd("vide", { key: "7d", compare: false }, NOW);
    expect(b.period.current.to).toBe("2026-10-18");
    expect(b.dataEnd.capped).toBe(false);
    expect(b.source).toBeNull();
  });

  it("non-régression : données à jour, période et chiffres inchangés", async () => {
    await makeSite("a-jour", "2026-10-18", "2026-10-19");
    const { period, dataEnd } = await traffic.resolveTrafficPeriodWithEnd("a-jour", { key: "7d", compare: true }, NOW);
    expect(period.current).toEqual({ from: "2026-10-12", to: "2026-10-18" });
    expect(dataEnd.capped).toBe(false);
    const r = (await traffic.loadTrafficReport("a-jour", period, { now: NOW }))!;
    expect(r.trends.clicks!.points).toHaveLength(7);
    expect(r.trends.sessions!.points).toHaveLength(7);
    expect(r.kpis.sessions).toEqual({ current: 35, previous: 35, change: 0 });
    expect(r.kpis.clicks).toEqual({ current: 70, previous: 70, change: 0 });
  });
});

const gscRowOf = (siteId: string, date: string, page: string, clicks: number) => ({ siteId, date, query: "seo", page, country: "civ", device: "MOBILE", clicks, impressions: clicks * 10, ctr: 0.1, position: 3 });

describe("dernier jour GA4 : jours finaux sans session", () => {
  it("GA4 importé jusqu'au 17 oct. (dernière session le 13) : les zéros du 14 au 17 sont tracés, variation et aucune phrase de retard", async () => {
    await makeSite("ga4-zeros", "2026-10-17", "2026-10-13");
    await db.prisma.seoSyncRun.create({ data: { siteId: "ga4-zeros", source: "GA4", kind: "DAILY", status: "SUCCESS", rangeFrom: "2026-09-01", rangeTo: "2026-10-17", finishedAt: new Date("2026-10-18T05:00:00Z") } });
    const { period, lastDays } = await traffic.resolveTrafficPeriodWithEnd("ga4-zeros", { key: "7d", compare: true }, NOW);
    expect(lastDays.ga4).toBe("2026-10-17");
    const r = (await traffic.loadTrafficReport("ga4-zeros", period, { now: NOW }))!;
    expect(r.trends.sessions!.points).toHaveLength(7);
    expect(r.trends.sessions!.points.slice(-4).map((p) => p.value)).toEqual([0, 0, 0, 0]);
    expect(r.kpis.sessions).toMatchObject({ current: 15, previous: 35 });
    expect(r.kpis.sessions!.change).not.toBeNull();
    expect(r.lastDays!.ga4).toBe("2026-10-17");
    expect(ga4EndNote(r)).toBeNull();
    // Sans l'option, la page relit les mêmes jours.
    const again = (await traffic.loadTrafficReport("ga4-zeros", period, { now: NOW, knownLastDays: lastDays }))!;
    expect(again.lastDays).toEqual(r.lastDays);
  });

  it("collecte réussie plus ancienne que la dernière ligne : la dernière ligne l'emporte", () => {
    expect(traffic.latestGa4Day("2026-10-17", "2026-10-10")).toBe("2026-10-17");
    expect(traffic.latestGa4Day("2026-10-13", "2026-10-17")).toBe("2026-10-17");
    expect(traffic.latestGa4Day("2026-10-13", null)).toBe("2026-10-13");
    expect(traffic.latestGa4Day(null, "2026-10-17")).toBeNull();
  });
});

describe("Search Console arrêtée depuis longtemps", () => {
  it("20 jours de retard, GA4 à jour : période à sa fin théorique, courbe clics coupée, variation clics retirée, GA4 intact", async () => {
    await makeSite("gsc-arretee", "2026-09-28", "2026-10-19");
    const end = await traffic.resolveTrafficPeriodWithEnd("gsc-arretee", { key: "28d", compare: true }, NOW);
    expect(end.period.current).toEqual({ from: "2026-09-21", to: "2026-10-18" });
    expect(end.dataEnd.capped).toBe(false);
    expect(dataEndNote(end.dataEnd)).toBeNull();
    expect(end.source).toBeNull();
    // Umami (route Umami) : la période ne recule pas.
    expect((await traffic.resolveTrafficPeriod("gsc-arretee", { key: "28d", compare: true }, NOW)).current.to).toBe("2026-10-18");

    const r = (await traffic.loadTrafficReport("gsc-arretee", end.period, { now: NOW, knownLastDays: end.lastDays }))!;
    expect(r.trends.clicks!.points.at(-1)).toEqual({ date: "2026-09-28", value: 10 });
    expect(r.trends.clicks!.points).toHaveLength(8);
    expect(r.kpis.clicks).toEqual({ current: 80, previous: null, change: null });
    expect(r.trends.sessions!.points).toHaveLength(28);
    expect(r.kpis.sessions!.previous).not.toBeNull();
    expect(gscEndNote(r)).toBe("Données Search Console jusqu'au 28 sept. 2026 : aucune donnée plus récente n'a été importée.");
    expect(ga4EndNote(r)).toBeNull();
  });

  it("frontière : 3 jours de retard = période décalée et phrase de retard ; 4 jours = fin théorique et phrase de source arrêtée", async () => {
    await makeSite("gsc-3j", "2026-10-15", "2026-10-19");
    const a = await traffic.resolveTrafficPeriodWithEnd("gsc-3j", { key: "7d", compare: true }, NOW);
    expect(a.period.current.to).toBe("2026-10-15");
    expect(a.dataEnd).toMatchObject({ capped: true, cappedDays: 3 });
    expect(dataEndNote(a.dataEnd, "Google")).toBe("Données jusqu'au 15 oct. 2026 : Google livre ses chiffres avec quelques jours de retard.");
    expect(a.source).toBe("GSC");

    await makeSite("gsc-4j", "2026-10-14", "2026-10-19");
    const b = await traffic.resolveTrafficPeriodWithEnd("gsc-4j", { key: "7d", compare: true }, NOW);
    expect(b.period.current.to).toBe("2026-10-18");
    expect(b.dataEnd).toMatchObject({ capped: false, latest: "2026-10-14" });
    expect(dataEndNote(b.dataEnd, "Google")).toBeNull();
    expect(b.source).toBeNull();
    const r = (await traffic.loadTrafficReport("gsc-4j", b.period, { now: NOW, knownLastDays: b.lastDays }))!;
    expect(gscEndNote(r)).toBe("Données Search Console jusqu'au 14 oct. 2026 : aucune donnée plus récente n'a été importée.");
  });

  it("retard normal : la période est toujours décalée, quelle que soit la source", async () => {
    const { period, dataEnd } = await traffic.resolveTrafficPeriodWithEnd("gsc-j3", { key: "7d", compare: true }, NOW);
    expect(period.current.to).toBe("2026-10-17");
    expect(dataEnd.capped).toBe(true);
  });
});

describe("même jour de référence que les autres écrans (Los Angeles)", () => {
  // 20 oct. 22:30 UTC : il est déjà le 21 à Paris, encore le 20 à Los Angeles.
  const LATE = new Date("2026-10-20T22:30:00Z");

  it("fin théorique et fin décalée identiques à celles de resolveDataPeriod (Los Angeles + retard Search Console)", async () => {
    const state = { key: "28d" as const, compare: true };
    for (const [site, latest] of [["a-jour", "2026-10-18"], ["gsc-j3", "2026-10-17"]] as const) {
      const expected = resolveDataPeriod({ ...state, today: todayIso(LATE, "America/Los_Angeles"), lagDays: GSC_LAG_DAYS, latest }).period;
      expect(await traffic.resolveTrafficPeriod(site, state, LATE)).toEqual(expected);
    }
    expect((await traffic.resolveTrafficPeriod("a-jour", state, LATE)).current.to).toBe("2026-10-18"); // Paris aurait donné le 19
  });
});

describe("tableau des pages : variation par ligne d'une source incomplète", () => {
  it("GA4 incomplet : sessions et conversions précédentes à null, clics intacts, mêmes lignes", async () => {
    await makeSite("masque-ga4", "2026-10-17", "2026-10-15");
    await db.prisma.gscRow.createMany({ data: [gscRowOf("masque-ga4", "2026-10-12", "https://exemple.com/", 4), gscRowOf("masque-ga4", "2026-10-05", "https://exemple.com/", 3)] });
    const { period } = await traffic.resolveTrafficPeriodWithEnd("masque-ga4", { key: "7d", compare: true }, NOW);
    const r = (await traffic.loadTrafficReport("masque-ga4", period, { now: NOW }))!;
    expect(r.rows.length).toBeGreaterThan(0);
    for (const row of r.rows) {
      expect(row.previous).not.toBeNull();
      expect(row.previous!.sessions).toBeNull();
      expect(row.previous!.conversions).toBeNull();
      expect(row.previous!.clicks).not.toBeNull();
    }
    expect(r.rows.find((x) => x.key === "/")!.previous!.clicks).toBe(3);
  });

  it("Search Console incomplète : clics et impressions précédents à null, sessions intactes", async () => {
    await makeSite("masque-gsc", "2026-10-17", "2026-10-19");
    await db.prisma.gscRow.createMany({ data: [gscRowOf("masque-gsc", "2026-10-12", "https://exemple.com/", 4), gscRowOf("masque-gsc", "2026-10-05", "https://exemple.com/", 3)] });
    const period = { key: "7d" as const, current: { from: "2026-10-12", to: "2026-10-18" }, previous: { from: "2026-10-05", to: "2026-10-11" }, days: 7, compare: true };
    const r = (await traffic.loadTrafficReport("masque-gsc", period, { now: NOW }))!;
    const row = r.rows.find((x) => x.key === "/")!;
    expect(row.previous).toMatchObject({ clicks: null, impressions: null });
    expect(row.previous!.sessions).toBe(35);
  });
});

describe("dernier jour Search Console sans agrégat journalier", () => {
  it("lit le dernier jour de GscRow (site sans GscDay) et le plan de requête utilise l'index, sans tri temporaire", async () => {
    await db.prisma.site.create({ data: { id: "sans-gscday", name: "s", domain: "exemple.com", scopeValue: "exemple.com/blog", scope: "SUBFOLDER", gscProperty: "sc-domain:exemple.com" } });
    await db.prisma.gscRow.createMany({
      data: [gscRowOf("sans-gscday", "2026-10-10", "https://exemple.com/blog/a", 2), gscRowOf("sans-gscday", "2026-10-14", "https://exemple.com/blog/b", 1), gscRowOf("sans-gscday", "2026-10-16", "https://exemple.com/autre", 9)],
    });
    const period = { key: "7d" as const, current: { from: "2026-10-12", to: "2026-10-18" }, previous: null, days: 7, compare: false };
    const r = (await traffic.loadTrafficReport("sans-gscday", period, { now: NOW }))!;
    expect(r.lastDays!.clicks).toBe("2026-10-14"); // la page hors portée du 16 ne compte pas

    const { Prisma } = await import("@/generated/prisma/client");
    const { gscPageScopeSql, pageScopeRule } = await import("@/lib/seo/scope-filter");
    const rule = pageScopeRule("SUBFOLDER", "exemple.com/blog")!;
    for (const table of ["GscRow", "GscPageDay"]) {
      const sql = Prisma.sql`EXPLAIN QUERY PLAN SELECT date FROM ${Prisma.raw(`"${table}"`)} WHERE siteId = ${"sans-gscday"} AND ${gscPageScopeSql(Prisma.sql`"page"`, rule)} ORDER BY date DESC LIMIT 1`;
      const plan = (await db.prisma.$queryRaw<Array<{ detail: string }>>(sql)).map((p) => p.detail);
      expect(plan.join(" | ")).toMatch(/USING (COVERING )?INDEX/);
      expect(plan.join(" | ")).not.toMatch(/TEMP B-TREE/);
      expect(plan.join(" | ")).not.toMatch(/SCAN \S+\s*$/);
    }
  });
});
