import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ctrAt } from "@/lib/seo/rank-ctr";
import type { DataBlock } from "../types";
import type { ResolveContext } from "./types";

/**
 * Blocs « Positions » contre une VRAIE base SQLite temporaire (migrations réelles).
 * Période du rapport : du 2026-09-07 au 2026-09-27 (lundis 7, 14, 21) ; précédente : du 2026-08-17 au 2026-09-06 (lundis 17, 24, 31 août).
 */

let dir: string;
let db: typeof import("@/lib/db");
let ranks: typeof import("./ranks");

const PERIOD = { start: "2026-09-07", end: "2026-09-27" };
const ctxFor = (siteId: string, period = PERIOD): ResolveContext => ({ siteId, period, now: new Date("2026-09-28T09:00:00") });
const resolve = (siteId: string, block: Record<string, unknown>, period?: { start: string; end: string }) =>
  ranks.resolveRanksBlock({ id: "b1", source: "ranks", period: "report", ...block } as unknown as DataBlock, ctxFor(siteId, period));

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-rep-ranks-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  ranks = await import("./ranks");
  await seed();
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

type Check = [keyword: string, week: string, position: number | null, url?: string | null, device?: "mobile" | "desktop"];

async function seedSite(id: string, keywords: string[], checks: Check[]) {
  await db.prisma.site.create({ data: { id, name: id, domain: `${id}.com`, scopeValue: `${id}.com`, country: "ci", language: "fr" } });
  for (const q of keywords) {
    await db.prisma.seoKeyword.create({ data: { id: `${id}-${q}`, siteId: id, seoSiteId: id, siteDomain: `${id}.com`, query: q, status: "TRACKED" } });
  }
  await db.prisma.seoRankCheck.createMany({
    data: checks.map(([keyword, week, position, url, device]) => ({
      siteId: id,
      keywordId: `${id}-${keyword}`,
      device: device ?? "mobile",
      locationCode: 2384,
      languageCode: "fr",
      weekStart: week,
      position,
      url: url === undefined ? (position === null ? null : `https://${id}.com/${keyword}`) : url,
    })),
  });
}

async function seed() {
  await seedSite("r1", ["k1", "k2", "k3"], [
    ["k1", "2026-08-31", 5, "https://r1.com/a"],
    ["k2", "2026-08-31", 12, "https://r1.com/a/"],
    ["k3", "2026-08-31", null],
    ["k1", "2026-09-07", 4, "https://r1.com/a"],
    ["k2", "2026-09-07", 15, "https://r1.com/a/"],
    ["k3", "2026-09-07", null],
    ["k1", "2026-09-14", 3, "https://r1.com/a"],
    ["k2", "2026-09-14", 12, "https://r1.com/a/"],
    ["k3", "2026-09-14", 50, "https://r1.com/c"],
    ["k1", "2026-09-21", 2, "https://r1.com/a"],
    ["k2", "2026-09-21", 14, "https://r1.com/a/"],
    ["k3", "2026-09-21", null],
    ["k1", "2026-09-14", 8, "https://r1.com/a", "desktop"],
  ]);
  await seedSite("r2", ["intrus"], [["intrus", "2026-09-21", 1], ["intrus", "2026-08-31", 1]]);
  await seedSite("r3", ["sans-releve"], []);
  // Rupture de méthode du 28/12/2026 : relevés de part et d'autre, puis seulement après.
  await seedSite("r5", ["k1"], [["k1", "2026-12-21", 9], ["k1", "2026-12-28", 4], ["k1", "2027-01-04", 3], ["k1", "2027-01-11", 2]]);
  await db.prisma.site.create({ data: { id: "r4", name: "r4", domain: "r4.com", scopeValue: "r4.com" } });
}

describe("rupture de méthode du 28/12/2026", () => {
  const notes = async (period: { start: string; end: string }) => {
    const now = new Date("2027-01-20T09:00:00");
    const out: Array<string | null> = [];
    for (const block of [
      { type: "metric", measure: "avg_position", compare: true },
      { type: "line", measures: ["avg_position"], compare: true },
      { type: "table", measures: ["avg_position", "improved"], dimension: "keyword", limit: 10, sortDir: "asc" },
    ]) {
      const b = await ranks.resolveRanksBlock({ id: "b1", source: "ranks", period: "report", ...block } as unknown as DataBlock, { siteId: "r5", period, now });
      out.push("note" in b ? b.note : null);
    }
    return out;
  };

  it("périodes à cheval : note sous les variations", async () => {
    for (const note of await notes({ start: "2026-12-28", end: "2027-01-03" })) expect(note).toContain("deux méthodes différentes");
  });

  it("après la rupture : aucune note", async () => {
    for (const note of await notes({ start: "2027-01-11", end: "2027-01-17" })) expect(note ?? "").not.toContain("méthodes");
  });
});

describe("nombre", () => {
  it("dernier relevé de la période, comparé au dernier relevé de la période précédente", async () => {
    const b = await resolve("r1", { type: "metric", measure: "top3", compare: true });
    if (b.type !== "metric") throw new Error("type");
    expect(b.value).toBe(1);
    expect(b.previous).toBe(0);
    expect(b.change).toMatchObject({ abs: 1, direction: "up", good: true });
    expect(b.note).toContain("21 sept. 2026");
  });

  it("position moyenne : non classé compte 100 ; baisse = amélioration", async () => {
    const b = await resolve("r1", { type: "metric", measure: "avg_position", compare: true });
    if (b.type !== "metric") throw new Error("type");
    expect(b.value).toBeCloseTo((2 + 14 + 100) / 3, 1);
    expect(b.previous).toBeCloseTo((5 + 12 + 100) / 3, 1);
    expect(b.change?.direction).toBe("down");
    expect(b.change?.good).toBe(true);
  });

  it("mots-clés suivis, top 10, top 100, visibilité en fraction", async () => {
    const get = async (measure: string) => {
      const b = await resolve("r1", { type: "metric", measure, compare: false });
      if (b.type !== "metric") throw new Error("type");
      return b.value;
    };
    expect(await get("keywords_tracked")).toBe(3);
    expect(await get("top10")).toBe(1);
    expect(await get("top100")).toBe(2);
    expect(await get("visibility")).toBeCloseTo((ctrAt(2) + ctrAt(14) + ctrAt(null)) / 3, 2);
  });

  it("en hausse / en baisse : comparaison au relevé précédent du mot-clé, entrées et sorties du top 100 comprises", async () => {
    const up = await resolve("r1", { type: "metric", measure: "improved", compare: true });
    const down = await resolve("r1", { type: "metric", measure: "declined", compare: true });
    if (up.type !== "metric" || down.type !== "metric") throw new Error("type");
    expect(up.value).toBe(1); // k1 : 3 -> 2
    expect(down.value).toBe(2); // k2 : 12 -> 14 ; k3 : 50 -> non classé
    // premier relevé de la période précédente : aucun relevé antérieur, valeur inconnue (pas 0)
    expect(up.previous).toBeNull();
  });

  it("aucun relevé dans la période : null et note, jamais la valeur d'une semaine antérieure", async () => {
    const b = await resolve("r1", { type: "metric", measure: "top3", compare: true }, { start: "2026-09-22", end: "2026-09-27" });
    expect(b).toMatchObject({ type: "metric", value: null, previous: null, change: null });
    expect(b.note).toContain("chaque semaine");
  });
});

describe("courbe", () => {
  it("un point par semaine, valeurs absentes à null, période précédente alignée", async () => {
    const b = await resolve("r1", { type: "line", measures: ["top3"], compare: true });
    if (b.type !== "line") throw new Error("type");
    expect(b.series[0].points).toEqual([
      { date: "2026-09-07", value: 0 },
      { date: "2026-09-14", value: 1 },
      { date: "2026-09-21", value: 1 },
    ]);
    expect(b.series[0].previousPoints).toEqual([
      { date: "2026-08-17", value: null },
      { date: "2026-08-24", value: null },
      { date: "2026-08-31", value: 0 },
    ]);
  });
});

describe("tableau, barres, anneau", () => {
  it("par mot-clé : position du mot-clé, non classé en dernier", async () => {
    const b = await resolve("r1", { type: "table", dimension: "keyword", measures: ["avg_position", "top3"], sortBy: "avg_position", sortDir: "asc", limit: 3 });
    if (b.type !== "table") throw new Error("type");
    expect(b.rows).toEqual([
      { label: "k1", values: [2, 1] },
      { label: "k2", values: [14, 0] },
      { label: "k3", values: [null, 0] },
    ]);
  });

  it("tableau limité", async () => {
    const b = await resolve("r1", { type: "table", dimension: "keyword", measures: ["avg_position"], sortDir: "desc", limit: 1 });
    if (b.type !== "table") throw new Error("type");
    expect(b.rows.map((r) => r.label)).toEqual(["k2"]);
  });

  it("par page : adresses fusionnées, mots-clés classés seulement", async () => {
    const b = await resolve("r1", { type: "table", dimension: "page", measures: ["keywords_tracked", "avg_position"], sortDir: "desc", limit: 5 });
    if (b.type !== "table") throw new Error("type");
    expect(b.rows).toEqual([{ label: "/a", values: [2, 8] }]);
  });

  it("par semaine", async () => {
    const b = await resolve("r1", { type: "table", dimension: "date", measures: ["top3"], sortBy: "top3", sortDir: "asc", limit: 5 });
    if (b.type !== "table") throw new Error("type");
    expect(b.rows.map((r) => r.values[0])).toEqual([0, 1, 1]);
    expect(b.rows[0].label).toBe("Semaine du 7 sept. 2026");
  });

  it("par appareil : mobile et ordinateur séparés, anneau", async () => {
    const b = await resolve("r1", { type: "donut", measure: "keywords_tracked", dimension: "device", limit: 6 });
    if (b.type !== "donut") throw new Error("type");
    expect(b.items).toEqual([
      { label: "Mobile", value: 3 },
      { label: "Ordinateur", value: 1 },
    ]);
    expect(b.total).toBe(4);
  });

  it("barres : les plus grandes valeurs ; anneau avec « Autres »", async () => {
    const bar = await resolve("r1", { type: "bar", measure: "keywords_tracked", dimension: "keyword", limit: 2 });
    if (bar.type !== "bar") throw new Error("type");
    expect(bar.items).toEqual([
      { label: "k1", value: 1 },
      { label: "k2", value: 1 },
    ]);
    const donut = await resolve("r1", { type: "donut", measure: "keywords_tracked", dimension: "keyword", limit: 2 });
    if (donut.type !== "donut") throw new Error("type");
    expect(donut.items).toEqual([
      { label: "k1", value: 1 },
      { label: "Autres", value: 2 },
    ]);
    expect(donut.total).toBe(3);
  });

  it("combinaison absurde : bloc vide avec note", async () => {
    const b = await resolve("r1", { type: "bar", measure: "top3", dimension: "date", limit: 3 });
    expect(b.note).toContain("courbe");
  });
});

describe("sans donnée et isolation", () => {
  it("site sans mot-clé suivi", async () => {
    const b = await resolve("r4", { type: "metric", measure: "top3", compare: true });
    expect(b).toMatchObject({ type: "metric", value: null, note: "Aucun mot-clé n'est suivi pour ce site." });
  });

  it("mots-clés sans aucun relevé", async () => {
    const b = await resolve("r3", { type: "table", dimension: "keyword", measures: ["avg_position"], sortDir: "asc", limit: 5 });
    expect(b).toMatchObject({ type: "table", rows: [] });
    expect(b.note).toContain("Aucune donnée Positions");
  });

  it("les relevés d'un autre site n'apparaissent jamais", async () => {
    const b = await resolve("r1", { type: "table", dimension: "keyword", measures: ["avg_position"], sortDir: "asc", limit: 50 });
    if (b.type !== "table") throw new Error("type");
    expect(b.rows.map((r) => r.label)).not.toContain("intrus");
    const other = await resolve("r2", { type: "metric", measure: "keywords_tracked", compare: false });
    if (other.type !== "metric") throw new Error("type");
    expect(other.value).toBe(1);
  });
});
