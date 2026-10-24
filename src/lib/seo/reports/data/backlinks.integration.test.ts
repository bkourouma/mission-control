import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { DataBlock } from "../types";
import type { ResolveContext, ResolvedBlock } from "./types";

/** Blocs « Liens entrants » contre une VRAIE base SQLite temporaire : dernier relevé daté au plus tard à la fin de la période. */

let dir: string;
let db: typeof import("@/lib/db");
let mod: typeof import("./backlinks");
let helpers: typeof import("./helpers");

const PERIOD = { start: "2026-09-01", end: "2026-09-30" }; // période précédente : 2 août → 31 août
const at = (month: number, day: number, hour = 12) => new Date(2026, month - 1, day, hour, 0, 0);
const ctxOf = (siteId: string): ResolveContext => ({ siteId, period: PERIOD, now: at(10, 5) });

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-rep-bl-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  mod = await import("./backlinks");
  helpers = await import("./helpers");
  for (const id of ["A", "B", "E", "L"]) await db.prisma.site.create({ data: { id, name: id, domain: `${id}.com`, scopeValue: `${id}.com` } });

  const snap = (id: string, siteId: string, date: string, total: number, ref: number, dofollow: number, nofollow: number, createdAt: Date) =>
    db.prisma.seoBacklinkSnapshot.create({ data: { id, siteId, date, totalBacklinks: total, referringDomains: ref, dofollow, nofollow, createdAt } });
  const domain = (snapshotId: string, name: string, backlinks: number) => db.prisma.seoReferringDomain.create({ data: { snapshotId, domain: name, backlinks } });

  await snap("a-aout", "A", "2026-08-20", 80, 8, 60, 20, at(8, 20));
  await snap("a-sept1", "A", "2026-09-08", 90, 9, 70, 20, at(9, 8, 9));
  await snap("a-sept1b", "A", "2026-09-08", 95, 9, 75, 20, at(9, 8, 15)); // même jour, créé plus tard : celui-ci compte
  await snap("a-sept2", "A", "2026-09-22", 120, 12, 90, 30, at(9, 22));
  await snap("a-oct", "A", "2026-10-03", 500, 50, 400, 100, at(10, 3)); // après la période : ignoré
  await domain("a-sept2", "petit.example", 2);
  await domain("a-sept2", "gros.example", 40);
  await domain("a-sept2", "moyen.example", 10);
  await domain("a-oct", "futur.example", 999);
  await snap("b-sept", "B", "2026-09-10", 7, 1, 7, 0, at(9, 10));
  await snap("l-oct", "L", "2026-10-03", 5, 1, 5, 0, at(10, 3)); // un seul relevé, après la période
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});
afterEach(() => vi.restoreAllMocks());

const metric = (measure: string, compare = true): DataBlock => ({ type: "metric", id: "m", source: "backlinks", period: "report", measure, compare });
const asType = <T extends ResolvedBlock["type"]>(b: ResolvedBlock, type: T) => {
  expect(b.type).toBe(type);
  return b as Extract<ResolvedBlock, { type: T }>;
};

describe("fonctions pures", () => {
  const snap = { id: "x", date: "2026-09-01", totalBacklinks: 10, referringDomains: 4, dofollow: 7, nofollow: 3 };
  it("mesures d'un relevé", () => {
    expect(["total_backlinks", "referring_domains", "dofollow", "nofollow"].map((m) => mod.backlinkMeasure(m, snap))).toEqual([10, 4, 7, 3]);
    expect(mod.backlinkMeasure("total_backlinks", null)).toBeNull();
    expect(mod.backlinkMeasure("inconnue", snap)).toBeNull();
  });
  it("mesures d'un domaine référent", () => {
    expect([mod.domainMeasure("total_backlinks", 12), mod.domainMeasure("referring_domains", 12), mod.domainMeasure("dofollow", 12)]).toEqual([12, 1, null]);
  });
  it("un relevé par jour : le dernier reçu", () => {
    expect(mod.onePerDay([{ date: "2026-09-02", v: 1 }, { date: "2026-09-01", v: 2 }, { date: "2026-09-02", v: 3 }])).toEqual([{ date: "2026-09-01", v: 2 }, { date: "2026-09-02", v: 3 }]);
  });
});

describe("sans relevé", () => {
  it("nombres : null et note propre, jamais 0", async () => {
    const m = asType(await mod.resolveBacklinksBlock(metric("total_backlinks"), ctxOf("E")), "metric");
    expect([m.value, m.previous, m.change, m.note]).toEqual([null, null, null, "Donnée non disponible : aucun relevé de liens entrants n'a encore été fait."]);
  });
  it("tableau et courbe vides avec la note", async () => {
    const t = asType(await mod.resolveBacklinksBlock({ type: "table", id: "t", source: "backlinks", period: "report", dimension: "domain", measures: ["total_backlinks"], sortDir: "desc", limit: 10 }, ctxOf("E")), "table");
    expect([t.rows, t.note]).toEqual([[], mod.NO_BACKLINK_NOTE]);
    const l = asType(await mod.resolveBacklinksBlock({ type: "line", id: "l", source: "backlinks", period: "report", measures: ["total_backlinks"], compare: true }, ctxOf("E")), "line");
    expect([l.series[0].points, l.note]).toEqual([[], mod.NO_BACKLINK_NOTE]);
  });
  it("relevés tous postérieurs à la période : valeurs nulles et note dédiée", async () => {
    const m = asType(await mod.resolveBacklinksBlock(metric("total_backlinks"), ctxOf("L")), "metric");
    expect([m.value, m.note]).toEqual([null, mod.NO_BACKLINK_IN_PERIOD_NOTE]);
  });
  it("lecture impossible : note d'indisponibilité", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(db.prisma.seoBacklinkSnapshot, "count").mockRejectedValue(new Error("base indisponible"));
    const m = asType(await mod.resolveBacklinksBlock(metric("total_backlinks"), ctxOf("A")), "metric");
    expect([m.value, m.note]).toEqual([null, helpers.UNAVAILABLE_NOTE]);
  });
});

describe("avec relevés", () => {
  it("nombres : dernier relevé de la période, comparé à la période précédente", async () => {
    const total = asType(await mod.resolveBacklinksBlock(metric("total_backlinks"), ctxOf("A")), "metric");
    expect([total.value, total.previous, total.change?.abs, total.change?.good]).toEqual([120, 80, 40, true]);
    expect(total.note).toBeNull();
    const get = async (m: string) => asType(await mod.resolveBacklinksBlock(metric(m, false), ctxOf("A")), "metric");
    expect([(await get("referring_domains")).value, (await get("dofollow")).value, (await get("nofollow")).value]).toEqual([12, 90, 30]);
    expect((await get("total_backlinks")).previous).toBeNull();
  });
  it("domaines référents du dernier relevé, triés, sans ceux d'un relevé postérieur", async () => {
    const t = asType(
      await mod.resolveBacklinksBlock({ type: "table", id: "t", source: "backlinks", period: "report", dimension: "domain", measures: ["total_backlinks", "dofollow"], sortBy: "total_backlinks", sortDir: "desc", limit: 2 }, ctxOf("A")),
      "table",
    );
    expect(t.rows).toEqual([
      { label: "gros.example", values: [40, null] },
      { label: "moyen.example", values: [10, null] },
    ]);
    const bar = asType(await mod.resolveBacklinksBlock({ type: "bar", id: "b", source: "backlinks", period: "report", measure: "total_backlinks", dimension: "domain", limit: 8 }, ctxOf("A")), "bar");
    expect(bar.items.map((i) => i.label)).toEqual(["gros.example", "moyen.example", "petit.example"]);
    expect(JSON.stringify(bar)).not.toContain("futur.example");
  });
  it("courbe : un point par relevé de la période, un seul par jour", async () => {
    const l = asType(await mod.resolveBacklinksBlock({ type: "line", id: "l", source: "backlinks", period: "report", measures: ["total_backlinks", "nofollow"], compare: true }, ctxOf("A")), "line");
    expect(l.series[0].points).toEqual([
      { date: "2026-09-08", value: 95 },
      { date: "2026-09-22", value: 120 },
    ]);
    expect(l.series[1].points.map((p) => p.value)).toEqual([20, 30]);
    expect(l.series[0].previousPoints).toEqual([{ date: "2026-08-20", value: 80 }]);
    expect(l.note).toBeNull();
  });
  it("tableau par relevé (dimension « date »)", async () => {
    const t = asType(
      await mod.resolveBacklinksBlock({ type: "table", id: "t", source: "backlinks", period: "report", dimension: "date", measures: ["total_backlinks"], sortBy: "total_backlinks", sortDir: "asc", limit: 10 }, ctxOf("A")),
      "table",
    );
    expect(t.rows.map((r) => r.values[0])).toEqual([95, 120]);
  });
  it("période sans relevé : courbe vide avec une note, nombres du dernier relevé antérieur", async () => {
    const l = asType(await mod.resolveBacklinksBlock({ type: "line", id: "l", source: "backlinks", period: "last_7_days", measures: ["total_backlinks"], compare: false }, ctxOf("B")), "line");
    expect([l.series[0].points, l.note]).toEqual([[], mod.NO_BACKLINK_POINT_NOTE]);
    const m = asType(await mod.resolveBacklinksBlock({ ...metric("total_backlinks"), period: "last_7_days" } as DataBlock, ctxOf("B")), "metric");
    expect(m.value).toBe(7);
  });
});
