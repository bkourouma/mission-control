import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DataBlock } from "../types";
import type { ResolveContext, ResolvedBlock } from "./types";

/**
 * Blocs « Vitesse » contre une VRAIE base SQLite temporaire (migrations réelles).
 * Période du rapport : septembre 2026 ; précédente : 2 août → 31 août.
 * Les modules sont importés APRÈS avoir fixé DATABASE_URL (sinon le client Prisma viserait la base locale).
 */

let dir: string;
let db: typeof import("@/lib/db");
let mod: typeof import("./speed");

const PERIOD = { start: "2026-09-01", end: "2026-09-30" };
const ctxOf = (siteId: string): ResolveContext => ({ siteId, period: PERIOD, now: new Date(2026, 9, 5, 12) });

type Row = { url: string; device: "MOBILE" | "DESKTOP"; date: string; labScore?: number; labLcpMs?: number; labCls?: number; cruxLcpMs?: number; cruxInpMs?: number; cruxCls?: number };

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-rep-speed-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  mod = await import("./speed");
  for (const id of ["A", "B", "C", "D"]) await db.prisma.site.create({ data: { id, name: id, domain: `${id}.com`, scopeValue: `${id}.com` } });
  const add = (siteId: string, rows: Row[]) => db.prisma.pageSpeedMeasure.createMany({ data: rows.map((r) => ({ siteId, ...r })) });
  await add("A", [
    { url: "https://a.com/home", device: "MOBILE", date: "2026-09-10", labScore: 80, labLcpMs: 3000, labCls: 0.2, cruxLcpMs: 2000, cruxInpMs: 200, cruxCls: 0.1 },
    { url: "https://a.com/home", device: "DESKTOP", date: "2026-09-10", labScore: 90, labLcpMs: 1000, labCls: 0.05 },
    { url: "https://a.com/blog", device: "MOBILE", date: "2026-09-20", labScore: 70, cruxLcpMs: 3000, cruxInpMs: 400, cruxCls: 0.3 },
    { url: "https://a.com/home", device: "MOBILE", date: "2026-08-15", labScore: 60, cruxLcpMs: 4000, cruxInpMs: 500, cruxCls: 0.4 },
  ]);
  await add("B", [{ url: "https://b.com/", device: "MOBILE", date: "2026-09-10", labScore: 10, cruxLcpMs: 9000, cruxInpMs: 900, cruxCls: 0.9 }]);
  await add("D", [{ url: "https://d.com/", device: "MOBILE", date: "2026-09-10", labScore: 50, labLcpMs: 2500, labCls: 0.1 }]); // laboratoire seulement
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const metric = (measure: string, compare = true): DataBlock => ({ type: "metric", id: "m", source: "speed", period: "report", measure, compare });
const asType = <T extends ResolvedBlock["type"]>(b: ResolvedBlock, type: T) => {
  expect(b.type).toBe(type);
  return b as Extract<ResolvedBlock, { type: T }>;
};

describe("vitesse : nombres", () => {
  it("score de performance : moyenne des mesures, avec comparaison", async () => {
    const m = asType(await mod.resolveSpeedBlock(metric("perf_score"), ctxOf("A")), "metric");
    expect([m.value, m.previous, m.change?.direction, m.change?.good]).toEqual([80, 60, "up", true]);
  });

  it("LCP : visiteurs d'abord, laboratoire à défaut, avec une note", async () => {
    const m = asType(await mod.resolveSpeedBlock(metric("lcp_ms"), ctxOf("A")), "metric");
    expect(m.value).toBe(2000); // (2000 + 1000 + 3000) / 3 : la mesure du 10 sept. sur ordinateur vient du laboratoire
    expect(m.previous).toBe(4000);
    expect(m.change?.good).toBe(true); // plus bas = mieux
    expect(m.note).toContain("laboratoire");
  });

  it("CLS arrondi et INP des visiteurs seulement", async () => {
    const cls = asType(await mod.resolveSpeedBlock(metric("cls"), ctxOf("A")), "metric");
    expect(cls.value).toBe(0.15);
    const inp = asType(await mod.resolveSpeedBlock(metric("inp_ms"), ctxOf("A")), "metric");
    expect([inp.value, inp.previous]).toEqual([300, 500]);
  });

  it("INP sans donnée des visiteurs : null (jamais 0) avec une note", async () => {
    const inp = asType(await mod.resolveSpeedBlock(metric("inp_ms"), ctxOf("D")), "metric");
    expect([inp.value, inp.change]).toEqual([null, null]);
    expect(inp.note).toContain("INP");
    const perf = asType(await mod.resolveSpeedBlock(metric("perf_score"), ctxOf("D")), "metric");
    expect(perf.value).toBe(50);
  });

  it("aucune mesure : null et note standard", async () => {
    const m = asType(await mod.resolveSpeedBlock(metric("perf_score"), ctxOf("C")), "metric");
    expect([m.value, m.previous, m.note]).toEqual([null, null, "Aucune donnée de vitesse sur cette période."]);
  });

  it("isolation par site", async () => {
    const b = asType(await mod.resolveSpeedBlock(metric("perf_score", false), ctxOf("B")), "metric");
    expect(b.value).toBe(10);
    const a = asType(await mod.resolveSpeedBlock(metric("perf_score", false), ctxOf("A")), "metric");
    expect(a.value).toBe(80);
  });
});

describe("vitesse : courbe, tableau, barres", () => {
  it("courbe quotidienne : jours sans mesure à null, période précédente alignée", async () => {
    const block: DataBlock = { type: "line", id: "l", source: "speed", period: "report", measures: ["perf_score"], compare: true };
    const line = asType(await mod.resolveSpeedBlock(block, ctxOf("A")), "line");
    const [s] = line.series;
    expect(s.points).toHaveLength(30);
    expect(s.points.find((p) => p.date === "2026-09-10")?.value).toBe(85);
    expect(s.points.find((p) => p.date === "2026-09-20")?.value).toBe(70);
    expect(s.points.find((p) => p.date === "2026-09-11")?.value).toBeNull();
    expect(s.previousPoints).toHaveLength(30);
    expect(s.previousPoints?.find((p) => p.date === "2026-08-15")?.value).toBe(60);
  });

  it("tableau par appareil : libellés français, tri, limite", async () => {
    const block: DataBlock = { type: "table", id: "t", source: "speed", period: "report", dimension: "device", measures: ["perf_score", "lcp_ms"], sortBy: "perf_score", sortDir: "desc", limit: 1 };
    const t = asType(await mod.resolveSpeedBlock(block, ctxOf("A")), "table");
    expect(t.rows).toEqual([{ label: "Ordinateur", values: [90, 1000] }]);
    const all = asType(await mod.resolveSpeedBlock({ ...block, limit: 5, sortDir: "asc" }, ctxOf("A")), "table");
    expect(all.rows.map((r) => r.label)).toEqual(["Mobile", "Ordinateur"]);
    expect(all.rows[0].values).toEqual([75, 2500]);
  });

  it("tableau par page", async () => {
    const block: DataBlock = { type: "table", id: "t", source: "speed", period: "report", dimension: "page", measures: ["perf_score"], sortDir: "desc", limit: 10 };
    const t = asType(await mod.resolveSpeedBlock(block, ctxOf("A")), "table");
    expect(t.rows).toEqual([
      { label: "https://a.com/home", values: [85] },
      { label: "https://a.com/blog", values: [70] },
    ]);
  });

  it("barres par page : les plus grandes valeurs, sans « Autres »", async () => {
    const block: DataBlock = { type: "bar", id: "b", source: "speed", period: "report", measure: "perf_score", dimension: "page", limit: 1 };
    const bar = asType(await mod.resolveSpeedBlock(block, ctxOf("A")), "bar");
    expect(bar.items).toEqual([{ label: "https://a.com/home", value: 85 }]);
  });

  it("états sans donnée : forme complète et note", async () => {
    const table = asType(await mod.resolveSpeedBlock({ type: "table", id: "t", source: "speed", period: "report", dimension: "page", measures: ["perf_score"], sortDir: "desc", limit: 5 }, ctxOf("C")), "table");
    expect([table.rows, table.note]).toEqual([[], "Aucune donnée de vitesse sur cette période."]);
    const line = asType(await mod.resolveSpeedBlock({ type: "line", id: "l", source: "speed", period: "report", measures: ["cls"], compare: false }, ctxOf("C")), "line");
    expect(line.series[0].points).toHaveLength(30);
    expect(line.series[0].points.every((p) => p.value === null)).toBe(true);
    expect(line.note).toBe("Aucune donnée de vitesse sur cette période.");
  });
});
