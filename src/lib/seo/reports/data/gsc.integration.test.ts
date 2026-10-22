import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DataBlock } from "../types";
import type { ResolveContext } from "./types";

/**
 * Blocs Search Console contre une VRAIE base SQLite temporaire (migrations réelles).
 * Période du rapport : du 2026-09-08 au 2026-09-14 ; période précédente : du 2026-09-01 au 2026-09-07.
 */

let dir: string;
let db: typeof import("@/lib/db");
let gsc: typeof import("./gsc");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-rep-gsc-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  gsc = await import("./gsc");
  await seed();
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const ctxFor = (siteId: string): ResolveContext => ({ siteId, period: { start: "2026-09-08", end: "2026-09-14" }, now: new Date("2026-09-15T08:00:00") });

const resolve = (siteId: string, block: Record<string, unknown>) =>
  gsc.resolveGscBlock({ id: "b1", source: "gsc", period: "report", ...block } as unknown as DataBlock, ctxFor(siteId));

type DayInput = { date: string; clicks: number; impressions: number; position: number; device?: string };
type RowInput = { date: string; query: string; page?: string; country?: string; device?: string; clicks: number; impressions: number; position: number };

async function seedSite(id: string, days: DayInput[], rows: RowInput[]) {
  await db.prisma.site.create({ data: { id, name: id, domain: `${id}.com`, scopeValue: `${id}.com` } });
  await db.prisma.gscDay.createMany({
    data: days.map((d) => ({ siteId: id, date: d.date, device: d.device ?? "ALL", clicks: d.clicks, impressions: d.impressions, ctr: d.impressions ? d.clicks / d.impressions : 0, position: d.position })),
  });
  await db.prisma.gscRow.createMany({
    data: rows.map((r) => ({
      siteId: id,
      date: r.date,
      query: r.query,
      page: r.page ?? `https://${id}.com/`,
      country: r.country ?? "civ",
      device: r.device ?? "DESKTOP",
      clicks: r.clicks,
      impressions: r.impressions,
      ctr: r.impressions ? r.clicks / r.impressions : 0,
      position: r.position,
    })),
  });
}

async function seed() {
  const days: DayInput[] = [
    // période courante
    { date: "2026-09-08", clicks: 10, impressions: 100, position: 2 },
    { date: "2026-09-10", clicks: 30, impressions: 300, position: 6 },
    { date: "2026-09-14", clicks: 5, impressions: 50, position: 10 },
    // période précédente
    { date: "2026-09-01", clicks: 10, impressions: 100, position: 5 },
    { date: "2026-09-02", clicks: 20, impressions: 400, position: 4 },
    { date: "2026-09-05", clicks: 20, impressions: 100, position: 3 },
    // appareils (le total ALL reste la référence)
    { date: "2026-09-08", device: "MOBILE", clicks: 30, impressions: 300, position: 4 },
    { date: "2026-09-10", device: "DESKTOP", clicks: 15, impressions: 150, position: 5 },
  ];
  const rows: RowInput[] = [
    { date: "2026-09-08", query: "alpha", clicks: 30, impressions: 300, position: 3 },
    { date: "2026-09-10", query: "beta", clicks: 10, impressions: 100, position: 8, country: "fra" },
    { date: "2026-09-14", query: "gamma", clicks: 5, impressions: 50, position: 12 },
    { date: "2026-09-09", query: "delta", clicks: 1, impressions: 40, position: 20 },
    { date: "2026-09-09", query: "epsilon", clicks: 1, impressions: 30, position: 25 },
    // période précédente : ne doit pas entrer dans les tableaux
    { date: "2026-09-02", query: "alpha", clicks: 99, impressions: 999, position: 1 },
  ];
  await seedSite("g1", days, rows);
  // Un autre site, avec des chiffres énormes : ne doit jamais apparaître chez g1.
  await seedSite("g2", [{ date: "2026-09-09", clicks: 9000, impressions: 90000, position: 1 }], [{ date: "2026-09-09", query: "intrus", clicks: 9000, impressions: 90000, position: 1 }]);
  await db.prisma.site.create({ data: { id: "g3", name: "g3", domain: "g3.com", scopeValue: "g3.com" } });
}

describe("nombre", () => {
  it("clics avec comparaison, variation dans le bon sens", async () => {
    const b = await resolve("g1", { type: "metric", measure: "clicks", compare: true });
    expect(b.type).toBe("metric");
    if (b.type !== "metric") return;
    expect(b.value).toBe(45);
    expect(b.previous).toBe(50);
    expect(b.previousPeriod).toEqual({ start: "2026-09-01", end: "2026-09-07" });
    expect(b.change).toMatchObject({ abs: -5, direction: "down", good: false });
    expect(b.change?.pct).toBeCloseTo(-0.1);
    expect(b.note).toBeNull();
  });

  it("position pondérée par les impressions ; baisse de position = amélioration inversée (lowerIsBetter)", async () => {
    const b = await resolve("g1", { type: "metric", measure: "position", compare: true });
    if (b.type !== "metric") throw new Error("type");
    expect(b.column.lowerIsBetter).toBe(true);
    expect(b.value).toBeCloseTo((2 * 100 + 6 * 300 + 10 * 50) / 450, 6);
    expect(b.previous).toBeCloseTo(4, 6);
    expect(b.change?.direction).toBe("up");
    expect(b.change?.good).toBe(false);
  });

  it("CTR en fraction ; sans comparaison, previous et change sont nuls", async () => {
    const b = await resolve("g1", { type: "metric", measure: "ctr", compare: false });
    if (b.type !== "metric") throw new Error("type");
    expect(b.value).toBeCloseTo(0.1, 6);
    expect(b.previous).toBeNull();
    expect(b.change).toBeNull();
    expect(b.previousPeriod).toBeNull();
  });

  it("période qui déborde ce qui est importé : note, calcul sur ce qui existe", async () => {
    const ctx = { siteId: "g1", period: { start: "2026-08-25", end: "2026-09-14" }, now: new Date("2026-09-15T08:00:00") };
    const b = await gsc.resolveGscBlock({ id: "b", source: "gsc", period: "report", type: "metric", measure: "clicks", compare: false } as unknown as DataBlock, ctx);
    if (b.type !== "metric") throw new Error("type");
    expect(b.value).toBe(95);
    expect(b.note).toContain("disponibles seulement");
  });
});

describe("courbe", () => {
  it("un point par jour, jours sans ligne à 0 (clics) ou null (CTR), période précédente alignée", async () => {
    const b = await resolve("g1", { type: "line", measures: ["clicks", "ctr"], compare: true });
    if (b.type !== "line") throw new Error("type");
    const [clicks, ctr] = b.series;
    expect(clicks.points.map((p) => p.date)).toEqual(["2026-09-08", "2026-09-09", "2026-09-10", "2026-09-11", "2026-09-12", "2026-09-13", "2026-09-14"]);
    expect(clicks.points.map((p) => p.value)).toEqual([10, 0, 30, 0, 0, 0, 5]);
    expect(ctr.points[1].value).toBeNull();
    expect(ctr.points[0].value).toBeCloseTo(0.1);
    expect(clicks.previousPoints).toHaveLength(7);
    expect(clicks.previousPoints?.[0]).toEqual({ date: "2026-09-01", value: 10 });
    expect(clicks.previousPoints?.[2]?.value).toBe(0);
  });

  it("jours hors de la période importée : null, jamais 0", async () => {
    const ctx = { siteId: "g1", period: { start: "2026-09-12", end: "2026-09-18" }, now: new Date("2026-09-19T08:00:00") };
    const b = await gsc.resolveGscBlock({ id: "b", source: "gsc", period: "report", type: "line", measures: ["clicks"], compare: false } as unknown as DataBlock, ctx);
    if (b.type !== "line") throw new Error("type");
    expect(b.series[0].points.map((p) => p.value)).toEqual([0, 0, 5, null, null, null, null]);
    expect(b.series[0].previousPoints).toBeNull();
  });
});

describe("tableau", () => {
  it("par requête, trié par clics et limité ; la note signale les requêtes anonymisées", async () => {
    const b = await resolve("g1", { type: "table", dimension: "query", measures: ["clicks", "impressions"], sortDir: "desc", limit: 2 });
    if (b.type !== "table") throw new Error("type");
    expect(b.rows).toEqual([
      { label: "alpha", values: [30, 300] },
      { label: "beta", values: [10, 100] },
    ]);
    expect(b.columns.map((c) => c.measure)).toEqual(["clicks", "impressions"]);
    expect(b.dimension).toEqual({ id: "query", label: "Requête" });
    expect(b.note).toContain("anonymisées");
  });

  it("tri sur la position croissante, indépendant du tri par clics", async () => {
    const b = await resolve("g1", { type: "table", dimension: "query", measures: ["clicks", "position"], sortBy: "position", sortDir: "asc", limit: 3 });
    if (b.type !== "table") throw new Error("type");
    expect(b.rows.map((r) => r.label)).toEqual(["alpha", "beta", "gamma"]);
    expect(b.rows[0].values[1]).toBeCloseTo(3);
  });

  it("par pays : code en majuscules ; par appareil : libellés français", async () => {
    const country = await resolve("g1", { type: "table", dimension: "country", measures: ["clicks"], sortDir: "desc", limit: 5 });
    if (country.type !== "table") throw new Error("type");
    expect(country.rows.map((r) => r.label)).toEqual(["CIV", "FRA"]);
    const device = await resolve("g1", { type: "table", dimension: "device", measures: ["clicks"], sortDir: "desc", limit: 5 });
    if (device.type !== "table") throw new Error("type");
    expect(device.rows).toEqual([
      { label: "Mobile", values: [30] },
      { label: "Ordinateur", values: [15] },
    ]);
  });

  it("par jour : une ligne par jour avec des impressions", async () => {
    const b = await resolve("g1", { type: "table", dimension: "date", measures: ["clicks"], sortDir: "desc", limit: 10 });
    if (b.type !== "table") throw new Error("type");
    expect(b.rows.map((r) => r.values[0])).toEqual([30, 10, 5]);
    expect(b.rows[0].label).toBe("10 sept. 2026");
  });
});

describe("barres et anneau", () => {
  it("barres : les plus grandes valeurs, sans « Autres »", async () => {
    const b = await resolve("g1", { type: "bar", measure: "clicks", dimension: "query", limit: 3 });
    if (b.type !== "bar") throw new Error("type");
    expect(b.items).toEqual([
      { label: "alpha", value: 30 },
      { label: "beta", value: 10 },
      { label: "gamma", value: 5 },
    ]);
    expect(b.items.some((i) => i.label === "Autres")).toBe(false);
  });

  it("anneau : parts les plus grandes, reste regroupé en « Autres », total = somme des parts", async () => {
    const b = await resolve("g1", { type: "donut", measure: "clicks", dimension: "query", limit: 3 });
    if (b.type !== "donut") throw new Error("type");
    expect(b.items).toEqual([
      { label: "alpha", value: 30 },
      { label: "beta", value: 10 },
      { label: "Autres", value: 7 },
    ]);
    expect(b.total).toBe(47);
    expect(b.items.reduce((s, i) => s + i.value, 0)).toBe(b.total);
  });

  it("combinaison absurde : bloc vide avec note, sans lever", async () => {
    const b = await resolve("g1", { type: "donut", measure: "ctr", dimension: "query", limit: 3 });
    expect(b.type).toBe("donut");
    expect(b.note).toContain("nombres");
    const bar = await resolve("g1", { type: "bar", measure: "clicks", dimension: "date", limit: 3 });
    expect(bar.note).toContain("courbe");
  });
});

describe("sans donnée et isolation", () => {
  it("site sans donnée : formes complètes, vides, avec note", async () => {
    const metric = await resolve("g3", { type: "metric", measure: "clicks", compare: true });
    expect(metric).toMatchObject({ type: "metric", value: null, previous: null, change: null, note: "Aucune donnée Search Console sur cette période." });
    const line = await resolve("g3", { type: "line", measures: ["clicks"], compare: false });
    expect(line).toMatchObject({ type: "line", note: "Aucune donnée Search Console sur cette période." });
    const table = await resolve("g3", { type: "table", dimension: "query", measures: ["clicks"], sortDir: "desc", limit: 5 });
    expect(table).toMatchObject({ type: "table", rows: [] });
    expect(table.note).toContain("Aucune donnée");
    const donut = await resolve("g3", { type: "donut", measure: "clicks", dimension: "query", limit: 4 });
    expect(donut).toMatchObject({ type: "donut", items: [], total: 0 });
  });

  it("période sans donnée d'un site qui en a ailleurs : note « aucune donnée »", async () => {
    const ctx = { siteId: "g1", period: { start: "2025-01-01", end: "2025-01-07" }, now: new Date("2026-09-15T08:00:00") };
    const b = await gsc.resolveGscBlock({ id: "b", source: "gsc", period: "report", type: "metric", measure: "clicks", compare: false } as unknown as DataBlock, ctx);
    expect(b.note).toBe("Aucune donnée Search Console sur cette période.");
  });

  it("les lignes d'un autre site n'apparaissent jamais", async () => {
    const table = await resolve("g1", { type: "table", dimension: "query", measures: ["clicks"], sortDir: "desc", limit: 50 });
    if (table.type !== "table") throw new Error("type");
    expect(table.rows.map((r) => r.label)).not.toContain("intrus");
    const metric = await resolve("g1", { type: "metric", measure: "clicks", compare: false });
    if (metric.type !== "metric") throw new Error("type");
    expect(metric.value).toBe(45);
    const other = await resolve("g2", { type: "metric", measure: "clicks", compare: false });
    if (other.type !== "metric") throw new Error("type");
    expect(other.value).toBe(9000);
  });
});
