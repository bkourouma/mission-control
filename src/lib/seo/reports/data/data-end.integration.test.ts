import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { DataBlock } from "../types";
import type { ResolveContext } from "./types";

/**
 * Fin de données (Google livre avec du retard) contre une VRAIE base SQLite temporaire (migrations réelles).
 * Période du rapport : du 2026-09-08 au 2026-09-14 (7 jours) ; période précédente : du 2026-09-01 au 2026-09-07.
 * Chaque site porte 10 clics (ou 10 sessions) par jour : à fenêtres complètes, la variation est nulle.
 */

let dir: string;
let db: typeof import("@/lib/db");
let gsc: typeof import("./gsc");
let ga4: typeof import("./ga4");
let resolveMod: typeof import("./resolve");
let endMod: typeof import("./data-end");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-rep-end-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  gsc = await import("./gsc");
  ga4 = await import("./ga4");
  resolveMod = await import("./resolve");
  endMod = await import("./data-end");
  await seed();
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const week = { start: "2026-09-08", end: "2026-09-14" };
const month = { start: "2026-08-18", end: "2026-09-14" };
const ctxFor = (siteId: string, period = week): ResolveContext => ({ siteId, period, now: new Date("2026-09-15T08:00:00") });
const block = (b: Record<string, unknown>) => ({ id: "b1", period: "report", ...b }) as unknown as DataBlock;
const noteOf = (b: unknown): string | null => (b as { note: string | null }).note;

function days(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

async function createSite(id: string, ga4PropertyId: string | null) {
  await db.prisma.site.create({ data: { id, name: id, domain: `${id}.com`, scopeValue: `${id}.com`, ga4PropertyId } });
}

async function seedGsc(id: string, from: string, to: string, withSite = true, clicks = 10, property: string | null = null) {
  if (withSite) await createSite(id, property);
  await db.prisma.gscDay.createMany({ data: days(from, to).map((date) => ({ siteId: id, date, device: "ALL", clicks, impressions: 100, ctr: 0.1, position: 5 })) });
}

async function seedGa4(id: string, from: string, to: string, withSite = true, sessions = 10) {
  if (withSite) await createSite(id, "123");
  await db.prisma.ga4DailyPage.createMany({ data: days(from, to).map((date) => ({ siteId: id, date, landingPage: "/", sessions, conversions: sessions ? 1 : 0 })) });
}

async function seed() {
  await seedGsc("gsc-ok", "2026-07-21", "2026-09-14"); // à jour
  await seedGa4("ga-ok", "2026-07-21", "2026-09-14");
  for (const lag of [1, 2, 3]) {
    const end = `2026-09-${String(14 - lag).padStart(2, "0")}`;
    await seedGsc(`gsc-late${lag}`, "2026-07-21", end);
    await seedGa4(`ga-late${lag}`, "2026-07-21", end);
  }
  await seedGsc("gsc-stop", "2026-07-21", "2026-09-04"); // arrêté depuis 10 jours
  await seedGa4("ga-stop", "2026-07-21", "2026-09-04");
  // Un site dont les deux sources sont à jour.
  await seedGsc("both-ok", "2026-07-21", "2026-09-14", true, 10, "123");
  await seedGa4("both-ok", "2026-07-21", "2026-09-14", false);
  // Un site avec les deux sources en retard d'un jour.
  await seedGsc("both-late", "2026-07-21", "2026-09-13", true, 10, "123");
  await seedGa4("both-late", "2026-07-21", "2026-09-13", false);
  // Un site avec les deux sources arrêtées.
  await seedGsc("both-stop", "2026-07-21", "2026-09-04", true, 10, "123");
  await seedGa4("both-stop", "2026-07-21", "2026-09-04", false);
  // Anneau Search Console dont le total est nul : bloc rendu vide.
  await seedGsc("gsc-zero", "2026-07-21", "2026-09-13", true, 0);
  await db.prisma.gscRow.create({ data: { siteId: "gsc-zero", date: "2026-09-10", query: "q", page: "https://gsc-zero.com/", country: "civ", device: "DESKTOP", clicks: 0, impressions: 5, ctr: 0, position: 4 } });
  // GA4 sans aucune session : barres et anneau vides, nombre rendu.
  await seedGa4("ga-zero", "2026-07-21", "2026-09-13", true, 0);
  // GA4 : dernières lignes au 10 sept., dernière collecte réussie jusqu'au 14 (à jour) ou au 13 (un jour de retard).
  await seedGa4("ga-run-ok", "2026-07-21", "2026-09-10");
  await seedGa4("ga-run-late", "2026-07-21", "2026-09-10");
  for (const [siteId, rangeTo] of [["ga-run-ok", "2026-09-14"], ["ga-run-late", "2026-09-13"]]) {
    await db.prisma.seoSyncRun.create({ data: { siteId, source: "GA4", kind: "DAILY", status: "SUCCESS", rangeFrom: "2026-07-21", rangeTo } });
  }
}

const lateGsc = (day: string) => `Données Search Console jusqu'au ${day} : Google livre ses chiffres avec quelques jours de retard.`;
const lateGa4 = (day: string) => `Données Google Analytics 4 jusqu'au ${day} : Google livre ses chiffres avec quelques jours de retard.`;
const STOP_GSC = "Données Search Console jusqu'au 4 sept. 2026 : aucune donnée plus récente n'a été importée.";
const STOP_GA4 = "Données Google Analytics 4 jusqu'au 4 sept. 2026 : aucune donnée plus récente n'a été importée.";
const DAY_LABEL: Record<number, string> = { 1: "13 sept. 2026", 2: "12 sept. 2026", 3: "11 sept. 2026" };

describe("Search Console", () => {
  it("période close : résultat inchangé, aucune phrase", async () => {
    const m = await gsc.resolveGscBlock(block({ source: "gsc", type: "metric", measure: "clicks", compare: true }), ctxFor("gsc-ok"));
    if (m.type !== "metric") throw new Error("type");
    expect(m).toMatchObject({ value: 70, previous: 70, period: week, previousPeriod: { start: "2026-09-01", end: "2026-09-07" }, note: null });
    expect(m.change?.direction).toBe("flat");
  });

  it.each([1, 2, 3])("%i jour(s) de retard : fenêtres décalées, variation nulle (elle était négative avant le correctif), courbe sans zéro final", async (lag) => {
    const site = `gsc-late${lag}`;
    const endDay = `2026-09-${String(14 - lag).padStart(2, "0")}`;
    const m = await gsc.resolveGscBlock(block({ source: "gsc", type: "metric", measure: "clicks", compare: true }), ctxFor(site));
    if (m.type !== "metric") throw new Error("type");
    expect(m.period).toEqual({ start: `2026-09-${String(8 - lag).padStart(2, "0")}`, end: endDay });
    expect(m.previousPeriod).toEqual({ start: lag === 1 ? "2026-08-31" : `2026-08-${String(32 - lag).padStart(2, "0")}`, end: `2026-09-${String(7 - lag).padStart(2, "0")}` });
    expect(m).toMatchObject({ value: 70, previous: 70 });
    expect(m.change).toMatchObject({ abs: 0, direction: "flat" });
    expect(m.note).toBe(lateGsc(DAY_LABEL[lag]));
    const l = await gsc.resolveGscBlock(block({ source: "gsc", type: "line", measures: ["clicks"], compare: true }), ctxFor(site));
    if (l.type !== "line") throw new Error("type");
    expect(l.series[0].points.map((p) => p.value)).toEqual([10, 10, 10, 10, 10, 10, 10]);
    expect(l.series[0].points.at(-1)?.date).toBe(endDay);
    expect(l.series[0].previousPoints?.map((p) => p.value)).toEqual([10, 10, 10, 10, 10, 10, 10]);
  });

  it("1 jour de retard : un tableau lit la même fenêtre décalée que l'écran", async () => {
    const t = await gsc.resolveGscBlock(block({ source: "gsc", type: "table", dimension: "date", measures: ["clicks"], sortDir: "asc", limit: 20 }), ctxFor("gsc-late1"));
    if (t.type !== "table") throw new Error("type");
    expect(t.period).toEqual({ start: "2026-09-07", end: "2026-09-13" });
    expect(t.rows).toHaveLength(7);
    expect(t.note).toBe(lateGsc("13 sept. 2026"));
  });

  it("collecte arrêtée : période inchangée, comparaison retirée, courbe coupée, phrase « aucune donnée plus récente »", async () => {
    const m = await gsc.resolveGscBlock(block({ source: "gsc", type: "metric", measure: "clicks", compare: true }), ctxFor("gsc-stop", month));
    if (m.type !== "metric") throw new Error("type");
    expect(m.period).toEqual(month);
    expect(m.previousPeriod).toBeNull();
    expect(m.previous).toBeNull();
    expect(m.change).toBeNull();
    expect(m.value).toBe(180); // 18 août au 4 sept. : 18 jours livrés
    expect(m.note).toBe(STOP_GSC);
    const l = await gsc.resolveGscBlock(block({ source: "gsc", type: "line", measures: ["clicks"], compare: true }), ctxFor("gsc-stop", month));
    if (l.type !== "line") throw new Error("type");
    expect(l.series[0].previousPoints).toBeNull();
    expect(l.previousPeriod).toBeNull();
    expect(l.series[0].points.at(-1)).toEqual({ date: "2026-09-14", value: null });
    expect(l.series[0].points.find((p) => p.date === "2026-09-04")?.value).toBe(10);
    expect(l.note).toBe(STOP_GSC);
  });
});

describe("Google Analytics 4", () => {
  it("période close : résultat inchangé, aucune phrase", async () => {
    const m = await ga4.resolveGa4Block(block({ source: "ga4", type: "metric", measure: "sessions", compare: true }), ctxFor("ga-ok"));
    if (m.type !== "metric") throw new Error("type");
    expect(m).toMatchObject({ value: 70, previous: 70, period: week, note: null });
  });

  it.each([1, 2, 3])("%i jour(s) de retard : fenêtres décalées, variation nulle, courbe complète", async (lag) => {
    const site = `ga-late${lag}`;
    const m = await ga4.resolveGa4Block(block({ source: "ga4", type: "metric", measure: "sessions", compare: true }), ctxFor(site));
    if (m.type !== "metric") throw new Error("type");
    expect(m.period.end).toBe(`2026-09-${String(14 - lag).padStart(2, "0")}`);
    expect(m).toMatchObject({ value: 70, previous: 70 });
    expect(m.change).toMatchObject({ abs: 0, direction: "flat" });
    expect(m.note).toBe(lateGa4(DAY_LABEL[lag]));
    const l = await ga4.resolveGa4Block(block({ source: "ga4", type: "line", measures: ["sessions"], compare: true }), ctxFor(site));
    if (l.type !== "line") throw new Error("type");
    expect(l.series[0].points.map((p) => p.value)).toEqual([10, 10, 10, 10, 10, 10, 10]);
    expect(l.series[0].previousPoints).toHaveLength(7);
  });

  it("collecte arrêtée : période inchangée, comparaison retirée, courbe coupée, phrase d'arrêt", async () => {
    const m = await ga4.resolveGa4Block(block({ source: "ga4", type: "metric", measure: "sessions", compare: true }), ctxFor("ga-stop", month));
    if (m.type !== "metric") throw new Error("type");
    expect(m.period).toEqual(month);
    expect(m).toMatchObject({ previousPeriod: null, previous: null, change: null, value: 180, note: STOP_GA4 });
    const l = await ga4.resolveGa4Block(block({ source: "ga4", type: "line", measures: ["sessions"], compare: true }), ctxFor("ga-stop", month));
    if (l.type !== "line") throw new Error("type");
    expect(l.series[0].previousPoints).toBeNull();
    expect(l.series[0].points.at(-1)?.value).toBeNull();
    expect(l.note).toBe(STOP_GA4);
  });
});

describe("dernière collecte GA4 (SeoSyncRun) : jours sans ligne jusqu'à rangeTo = vrais zéros", () => {
  it("données à jour : points entre la dernière ligne et rangeTo à 0 (et non null), plus de note de couverture", async () => {
    const l = await ga4.resolveGa4Block(block({ source: "ga4", type: "line", measures: ["sessions"], compare: false }), ctxFor("ga-run-ok"));
    if (l.type !== "line") throw new Error("type");
    expect(l.series[0].points.map((p) => p.value)).toEqual([10, 10, 10, 0, 0, 0, 0]);
    expect(l.note).toBeNull();
    const m = await ga4.resolveGa4Block(block({ source: "ga4", type: "metric", measure: "sessions", compare: false }), ctxFor("ga-run-ok"));
    expect(noteOf(m)).toBeNull();
  });

  it("1 jour de retard : fenêtre décalée jusqu'à rangeTo, zéros réels conservés, phrase de retard", async () => {
    const l = await ga4.resolveGa4Block(block({ source: "ga4", type: "line", measures: ["sessions"], compare: true }), ctxFor("ga-run-late"));
    if (l.type !== "line") throw new Error("type");
    expect(l.period).toEqual({ start: "2026-09-07", end: "2026-09-13" });
    expect(l.series[0].points.map((p) => p.value)).toEqual([10, 10, 10, 10, 0, 0, 0]);
    expect(l.note).toBe(lateGa4("13 sept. 2026"));
  });
});

describe("une seule fois par rapport et par source", () => {
  it("la phrase n'apparaît que sur le premier bloc de chaque source ; chaque source a la sienne", async () => {
    const blocks = [
      block({ id: "g1", source: "gsc", type: "metric", measure: "clicks", compare: true }),
      block({ id: "a1", source: "ga4", type: "metric", measure: "sessions", compare: true }),
      block({ id: "g2", source: "gsc", type: "metric", measure: "impressions", compare: true }),
      block({ id: "a2", source: "ga4", type: "line", measures: ["sessions"], compare: true }),
      block({ id: "g3", source: "gsc", type: "line", measures: ["clicks"], compare: true }),
    ] as DataBlock[];
    const out = await resolveMod.resolveReportBlocks(blocks, ctxFor("both-late"));
    expect(out.map(noteOf)).toEqual([lateGsc("13 sept. 2026"), lateGa4("13 sept. 2026"), null, null, null]);
    expect(out.every((b) => "period" in b && b.period.end === "2026-09-13")).toBe(true);
  });

  it("deux rapports successifs annoncent chacun la phrase (état propre à chaque rapport)", async () => {
    const blocks = [block({ source: "gsc", type: "metric", measure: "clicks", compare: true })] as DataBlock[];
    const a = await resolveMod.resolveReportBlocks(blocks, ctxFor("gsc-late1"));
    const b = await resolveMod.resolveReportBlocks(blocks, ctxFor("gsc-late1"));
    expect([a[0], b[0]].map(noteOf)).toEqual([lateGsc("13 sept. 2026"), lateGsc("13 sept. 2026")]);
  });

  it("sources arrêtées : le premier bloc de chaque source dit l'arrêt, les suivants gardent leur note de couverture", async () => {
    const blocks = [
      block({ id: "g1", source: "gsc", type: "metric", measure: "clicks", compare: true }),
      block({ id: "g2", source: "gsc", type: "metric", measure: "impressions", compare: true }),
      block({ id: "a1", source: "ga4", type: "metric", measure: "sessions", compare: true }),
      block({ id: "a2", source: "ga4", type: "metric", measure: "conversions", compare: true }),
    ] as DataBlock[];
    const out = await resolveMod.resolveReportBlocks(blocks, ctxFor("both-stop", month));
    const notes = out.map(noteOf);
    expect(notes[0]).toBe(STOP_GSC);
    expect(notes[1]).toContain("Données Search Console disponibles seulement du");
    expect(notes[2]).toBe(STOP_GA4);
    expect(notes[3]).toContain("Données Google Analytics 4 disponibles seulement du");
    expect(notes.filter((n) => n?.includes("aucune donnée plus récente"))).toHaveLength(2);
  });

  it("un bloc rendu vide ne consomme pas la phrase : elle apparaît sur le bloc suivant (Search Console)", async () => {
    const blocks = [
      block({ id: "d", source: "gsc", type: "donut", measure: "clicks", dimension: "query", limit: 3 }),
      block({ id: "m", source: "gsc", type: "metric", measure: "impressions", compare: true }),
    ] as DataBlock[];
    const out = await resolveMod.resolveReportBlocks(blocks, ctxFor("gsc-zero"));
    expect(noteOf(out[0])).toBe("Aucune donnée Search Console sur cette période.");
    expect(noteOf(out[1])).toBe(lateGsc("13 sept. 2026"));
  });

  it("un bloc rendu vide ne consomme pas la phrase : elle apparaît sur le bloc suivant (GA4, barres, anneau)", async () => {
    const blocks = [
      block({ id: "b", source: "ga4", type: "bar", measure: "sessions", dimension: "page", limit: 3 }),
      block({ id: "d", source: "ga4", type: "donut", measure: "sessions", dimension: "page", limit: 3 }),
      block({ id: "m", source: "ga4", type: "metric", measure: "sessions", compare: true }),
    ] as DataBlock[];
    const out = await resolveMod.resolveReportBlocks(blocks, ctxFor("ga-zero"));
    expect(out.map(noteOf)).toEqual(["Aucune donnée Google Analytics 4 sur cette période.", "Aucune donnée Google Analytics 4 sur cette période.", lateGa4("13 sept. 2026")]);
  });
});

describe("lecture partagée", () => {
  it("GA4 : la couverture n'est lue qu'une fois par rapport (et à chaque bloc sans état partagé)", async () => {
    const spy = vi.spyOn(db.prisma.ga4DailyPage, "aggregate");
    const blocks = [0, 1, 2].map((i) => block({ id: `m${i}`, source: "ga4", type: "metric", measure: "sessions", compare: true })) as DataBlock[];
    await resolveMod.resolveReportBlocks(blocks, ctxFor("ga-ok"));
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockClear();
    for (const b of blocks) await ga4.resolveGa4Block(b, ctxFor("ga-ok"));
    expect(spy).toHaveBeenCalledTimes(3);
    spy.mockRestore();
  });

  it("une lecture en échec n'est pas gardée : le bloc suivant la retente", async () => {
    const ctx: ResolveContext = { ...ctxFor("ga-ok"), dataEnd: { announced: new Set(), cache: new Map() } };
    const load = vi.fn<() => Promise<string | null>>().mockRejectedValueOnce(new Error("base indisponible")).mockResolvedValue("2026-09-13");
    await expect(endMod.reportWindows(ctx, "gsc", week, null, load)).rejects.toThrow("base indisponible");
    const retry = await endMod.reportWindows(ctx, "gsc", week, null, load);
    expect(load).toHaveBeenCalledTimes(2);
    expect(retry.current).toEqual({ start: "2026-09-07", end: "2026-09-13" });
    await endMod.reportWindows(ctx, "gsc", week, null, load);
    expect(load).toHaveBeenCalledTimes(2); // succès : gardé
  });
});

describe("champ dataEnd des blocs et couverture du résumé", () => {
  const sevenDays = (id: string, source: string, measure: string) => block({ id, source, type: "metric", measure, compare: true, period: "last_7_days" });
  const reportBlock = (id: string, source: string, measure: string) => block({ id, source, type: "metric", measure, compare: true });

  async function resolveAll(site: string, period = week) {
    const blocks = [reportBlock("g1", "gsc", "clicks"), sevenDays("g7", "gsc", "clicks"), reportBlock("a1", "ga4", "sessions"), sevenDays("a7", "ga4", "sessions")] as DataBlock[];
    return resolveMod.resolveReportBlocks(blocks, ctxFor(site, period));
  }

  it("données à jour : aucune clé dataEnd dans les blocs (JSON inchangé), aucune couverture, même avec des blocs « 7 derniers jours »", async () => {
    const out = await resolveAll("both-ok");
    expect(out.every((b) => !("dataEnd" in b))).toBe(true);
    expect(JSON.stringify(out)).not.toContain("dataEnd");
    const { summaryCoverage } = await import("../summary");
    expect(summaryCoverage(out)).toEqual([]);
  });

  it("1 jour de retard : une entrée par source avec le dernier jour livré exact", async () => {
    const out = await resolveAll("both-late");
    const { summaryCoverage } = await import("../summary");
    expect(summaryCoverage(out)).toEqual([
      { source: "Search Console", dernierJourLivre: "2026-09-13", phrase: lateGsc("13 sept. 2026") },
      { source: "Google Analytics 4", dernierJourLivre: "2026-09-13", phrase: lateGa4("13 sept. 2026") },
    ]);
  });

  it("sources arrêtées : dernier jour livré et phrase d'arrêt", async () => {
    const out = await resolveAll("both-stop", month);
    const { summaryCoverage } = await import("../summary");
    expect(summaryCoverage(out)).toEqual([
      { source: "Search Console", dernierJourLivre: "2026-09-04", phrase: STOP_GSC },
      { source: "Google Analytics 4", dernierJourLivre: "2026-09-04", phrase: STOP_GA4 },
    ]);
  });
});
