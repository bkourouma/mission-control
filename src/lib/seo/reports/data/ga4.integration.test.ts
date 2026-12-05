import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DataBlock } from "../types";
import type { ResolveContext } from "./types";

/**
 * Blocs Google Analytics 4 contre une VRAIE base SQLite temporaire (migrations réelles).
 * Période du rapport : du 2026-09-08 au 2026-09-14 ; période précédente : du 2026-09-01 au 2026-09-07.
 */

let dir: string;
let db: typeof import("@/lib/db");
let ga4: typeof import("./ga4");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-rep-ga4-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  ga4 = await import("./ga4");
  await seed();
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const ctxFor = (siteId: string, period = { start: "2026-09-08", end: "2026-09-14" }): ResolveContext => ({ siteId, period, now: new Date("2026-09-15T08:00:00") });

const resolve = (siteId: string, block: Record<string, unknown>, period?: { start: string; end: string }) =>
  ga4.resolveGa4Block({ id: "b1", source: "ga4", period: "report", ...block } as unknown as DataBlock, ctxFor(siteId, period));

type Row = [date: string, landingPage: string, sessions: number, conversions: number];

async function seedSite(id: string, property: string | null, rows: Row[]) {
  await db.prisma.site.create({ data: { id, name: id, domain: `${id}.com`, scopeValue: `${id}.com`, ga4PropertyId: property } });
  await db.prisma.ga4DailyPage.createMany({ data: rows.map(([date, landingPage, sessions, conversions]) => ({ siteId: id, date, landingPage, sessions, conversions })) });
}

async function seed() {
  await seedSite("a1", "123456", [
    // courante
    ["2026-09-08", "/tarifs", 100, 5],
    ["2026-09-08", "/Tarifs/", 20, 1], // même page (casse, barre finale)
    ["2026-09-10", "/blog/a", 60, 2],
    ["2026-09-12", "/blog/b", 40, 0],
    ["2026-09-14", "/contact", 10, 0.5],
    ["2026-09-14", "(not set)", 7, 0],
    ["2026-09-14", "/x", 3, 0],
    ["2026-09-14", "/y", 2, 0],
    // précédente
    ["2026-09-01", "/tarifs", 50, 2],
    ["2026-09-03", "/blog/a", 150, 4],
  ]);
  await seedSite("a2", "999", [["2026-09-09", "/intrus", 5000, 500]]);
  await seedSite("a3", "777", []); // propriété renseignée, rien d'importé
  await seedSite("a4", null, [["2026-09-09", "/", 10, 1]]); // pas de propriété
}

describe("nombre", () => {
  it("sessions avec comparaison", async () => {
    const b = await resolve("a1", { type: "metric", measure: "sessions", compare: true });
    if (b.type !== "metric") throw new Error("type");
    expect(b.value).toBe(242);
    expect(b.previous).toBe(200);
    expect(b.change).toMatchObject({ abs: 42, direction: "up", good: true });
    expect(b.change?.pct).toBeCloseTo(0.21);
    expect(b.note).toBeNull();
  });

  it("conversions décimales arrondies au centième", async () => {
    const b = await resolve("a1", { type: "metric", measure: "conversions", compare: false });
    if (b.type !== "metric") throw new Error("type");
    expect(b.value).toBe(8.5);
    expect(b.previous).toBeNull();
    expect(b.previousPeriod).toBeNull();
  });

  it("période de comparaison sans donnée : previous nul et note", async () => {
    const b = await resolve("a1", { type: "metric", measure: "sessions", compare: true }, { start: "2026-09-01", end: "2026-09-07" });
    if (b.type !== "metric") throw new Error("type");
    expect(b.value).toBe(200);
    expect(b.previous).toBeNull();
    expect(b.change).toBeNull();
    expect(b.note).toContain("comparaison");
  });
});

describe("courbe", () => {
  it("un point par jour, avec la période précédente", async () => {
    const b = await resolve("a1", { type: "line", measures: ["sessions"], compare: true });
    if (b.type !== "line") throw new Error("type");
    const s = b.series[0];
    expect(s.points.map((p) => p.value)).toEqual([120, 0, 60, 0, 40, 0, 22]);
    expect(s.previousPoints?.map((p) => p.value)).toEqual([50, 0, 150, 0, 0, 0, 0]);
    expect(s.previousPoints?.[0].date).toBe("2026-09-01");
  });

  it("jours hors de la période importée : null", async () => {
    const b = await resolve("a1", { type: "line", measures: ["sessions"], compare: false }, { start: "2026-09-13", end: "2026-09-18" });
    if (b.type !== "line") throw new Error("type");
    expect(b.series[0].points.map((p) => p.value)).toEqual([0, 22, null, null, null, null]);
    // Fin de période 4 jours après le dernier jour importé : collecte jugée arrêtée, la phrase d'arrêt remplace la note de couverture.
    expect(b.note).toBe("Données Google Analytics 4 jusqu'au 14 sept. 2026 : aucune donnée plus récente n'a été importée.");
  });
});

describe("tableau, barres, anneau", () => {
  it("par page : pages fusionnées, triées, limitées, sans « (not set) »", async () => {
    const b = await resolve("a1", { type: "table", dimension: "page", measures: ["sessions", "conversions"], sortDir: "desc", limit: 3 });
    if (b.type !== "table") throw new Error("type");
    expect(b.rows.map((r) => [r.label, ...r.values])).toEqual([
      ["/tarifs", 120, 6],
      ["/blog/a", 60, 2],
      ["/blog/b", 40, 0],
    ]);
    expect(b.dimension.label).toBe("Page d'arrivée");
    expect(b.note).toContain("7 sessions sans page");
  });

  it("tri croissant sur les conversions", async () => {
    const b = await resolve("a1", { type: "table", dimension: "page", measures: ["sessions", "conversions"], sortBy: "conversions", sortDir: "asc", limit: 2 });
    if (b.type !== "table") throw new Error("type");
    expect(b.rows.map((r) => r.values[1])).toEqual([0, 0]);
  });

  it("par jour", async () => {
    const b = await resolve("a1", { type: "table", dimension: "date", measures: ["sessions"], sortDir: "desc", limit: 2 });
    if (b.type !== "table") throw new Error("type");
    expect(b.rows.map((r) => r.values[0])).toEqual([120, 60]);
  });

  it("barres : les plus grandes valeurs, sans « Autres »", async () => {
    const b = await resolve("a1", { type: "bar", measure: "sessions", dimension: "page", limit: 2 });
    if (b.type !== "bar") throw new Error("type");
    expect(b.items).toEqual([
      { label: "/tarifs", value: 120 },
      { label: "/blog/a", value: 60 },
    ]);
  });

  it("anneau : « Autres » en dernier, total exact", async () => {
    const b = await resolve("a1", { type: "donut", measure: "sessions", dimension: "page", limit: 3 });
    if (b.type !== "donut") throw new Error("type");
    expect(b.items).toEqual([
      { label: "/tarifs", value: 120 },
      { label: "/blog/a", value: 60 },
      { label: "Autres", value: 55 },
    ]);
    expect(b.total).toBe(235);
  });
});

describe("sans donnée et isolation", () => {
  it("propriété non renseignée : note dédiée, formes complètes", async () => {
    const m = await resolve("a4", { type: "metric", measure: "sessions", compare: true });
    expect(m).toMatchObject({ type: "metric", value: null, change: null, note: "Google Analytics 4 n'est pas configuré pour ce site." });
    const t = await resolve("a4", { type: "table", dimension: "page", measures: ["sessions"], sortDir: "desc", limit: 5 });
    expect(t).toMatchObject({ type: "table", rows: [] });
  });

  it("propriété renseignée mais rien d'importé", async () => {
    const m = await resolve("a3", { type: "line", measures: ["sessions"], compare: false });
    expect(m).toMatchObject({ type: "line", note: "Aucune donnée Google Analytics 4 n'a encore été importée pour ce site." });
  });

  it("période sans donnée", async () => {
    const m = await resolve("a1", { type: "donut", measure: "sessions", dimension: "page", limit: 3 }, { start: "2025-01-01", end: "2025-01-07" });
    expect(m).toMatchObject({ type: "donut", items: [], total: 0, note: "Aucune donnée Google Analytics 4 sur cette période." });
  });

  it("les lignes d'un autre site n'apparaissent jamais", async () => {
    const t = await resolve("a1", { type: "table", dimension: "page", measures: ["sessions"], sortDir: "desc", limit: 50 });
    if (t.type !== "table") throw new Error("type");
    expect(t.rows.map((r) => r.label)).not.toContain("/intrus");
    const m = await resolve("a2", { type: "metric", measure: "sessions", compare: false });
    if (m.type !== "metric") throw new Error("type");
    expect(m.value).toBe(5000);
  });

  it("combinaison absurde : bloc vide avec note", async () => {
    const b = await resolve("a1", { type: "bar", measure: "sessions", dimension: "date", limit: 3 });
    expect(b.note).toContain("courbe");
  });
});

describe("portée du site", () => {
  it("sous-dossier : seuls les chemins de la portée sont comptés", async () => {
    await db.prisma.site.create({ data: { id: "a5", name: "a5", domain: "a5.com", scope: "SUBFOLDER", scopeValue: "a5.com/blog", ga4PropertyId: "55" } });
    await db.prisma.ga4DailyPage.createMany({
      data: [
        { siteId: "a5", date: "2026-09-09", landingPage: "/blog/x", sessions: 10, conversions: 0 },
        { siteId: "a5", date: "2026-09-09", landingPage: "/tarifs", sessions: 90, conversions: 0 },
      ],
    });
    const m = await resolve("a5", { type: "metric", measure: "sessions", compare: false });
    if (m.type !== "metric") throw new Error("type");
    expect(m.value).toBe(10);
  });
});
