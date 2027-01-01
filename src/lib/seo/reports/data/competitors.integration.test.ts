import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ctrAt } from "@/lib/seo/rank-ctr";
import type { DataBlock } from "../types";
import type { ResolveContext } from "./types";

/**
 * Blocs « Concurrents » contre une VRAIE base SQLite temporaire (migrations réelles).
 * Période du rapport : du 2026-09-07 au 2026-09-27 (lundis 7, 14, 21) ; précédente : du 2026-08-17 au 2026-09-06 (dernier lundi : 31 août).
 * Seuls les relevés des 31 août et 21 septembre ont des résultats détaillés (positions des concurrents).
 */

let dir: string;
let db: typeof import("@/lib/db");
let comp: typeof import("./competitors");

const PERIOD = { start: "2026-09-07", end: "2026-09-27" };
const ctxFor = (siteId: string, period = PERIOD): ResolveContext => ({ siteId, period, now: new Date("2026-09-28T09:00:00") });
const resolve = (siteId: string, block: Record<string, unknown>, period?: { start: string; end: string }) =>
  comp.resolveCompetitorsBlock({ id: "b1", source: "competitors", period: "report", ...block } as unknown as DataBlock, ctxFor(siteId, period));

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-rep-comp-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  comp = await import("./competitors");
  await seed();
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

type Check = [keyword: string, week: string, position: number | null, results?: Array<[number, string]>];

async function seedSite(id: string, keywords: string[], checks: Check[], competitors: string[]) {
  await db.prisma.site.create({ data: { id, name: id, domain: `${id}.com`, scopeValue: `${id}.com`, country: "ci", language: "fr" } });
  for (const q of keywords) {
    await db.prisma.seoKeyword.create({ data: { id: `${id}-${q}`, siteId: id, seoSiteId: id, siteDomain: `${id}.com`, query: q, status: "TRACKED" } });
  }
  await db.prisma.seoRankCheck.createMany({
    data: checks.map(([keyword, week, position, results]) => ({
      siteId: id,
      keywordId: `${id}-${keyword}`,
      device: "mobile",
      locationCode: 2384,
      languageCode: "fr",
      weekStart: week,
      position,
      url: position === null ? null : `https://${id}.com/${keyword}`,
      results: JSON.stringify(results ?? []),
    })),
  });
  if (competitors.length > 0) await db.prisma.siteCompetitor.createMany({ data: competitors.map((domain) => ({ siteId: id, domain })) });
}

async function seed() {
  await seedSite(
    "c1",
    ["k1", "k2", "k3"],
    [
      // 31 août : résultats détaillés
      ["k1", "2026-08-31", 5, [[4, "conc-a.com"]]],
      ["k2", "2026-08-31", 12, [[30, "autre.com"]]],
      ["k3", "2026-08-31", null, [[40, "autre.com"]]],
      // 7 et 14 septembre : relevés sans résultats détaillés
      ["k1", "2026-09-07", 4],
      ["k2", "2026-09-07", 15],
      ["k3", "2026-09-07", null],
      ["k1", "2026-09-14", 3],
      ["k2", "2026-09-14", 12],
      ["k3", "2026-09-14", 50],
      // 21 septembre : résultats détaillés
      ["k1", "2026-09-21", 2, [[1, "conc-a.com"], [2, "c1.com"]]],
      ["k2", "2026-09-21", 14, [[3, "www.conc-a.com"], [7, "blog.conc-b.com"]]],
      ["k3", "2026-09-21", null, [[20, "conc-b.com"]]],
    ],
    ["conc-a.com", "conc-b.com"],
  );
  await seedSite("c2", ["intrus"], [["intrus", "2026-09-21", 1, [[2, "conc-z.com"]]]], ["conc-z.com"]);
  await seedSite("c3", ["seul"], [["seul", "2026-09-21", 3]], []); // aucun concurrent suivi
  await seedSite(
    "c5",
    ["k"],
    ["2026-12-14", "2026-12-21", "2026-12-28", "2027-01-04", "2027-01-11"].map((week): Check => ["k", week, 5, [[4, "conc-a.com"]]]),
    ["conc-a.com"],
  );
  await db.prisma.site.create({ data: { id: "c4", name: "c4", domain: "c4.com", scopeValue: "c4.com" } });
}

// Clics estimés (poids 1 : aucun volume connu) à la semaine du 21 septembre.
const site = ctrAt(2) + ctrAt(14) + ctrAt(null);
const a = ctrAt(1) + ctrAt(3);
const b = ctrAt(7) + ctrAt(20);

describe("rupture de méthode du 28/12/2026", () => {
  const notes = async (period: { start: string; end: string }) => {
    const out: Array<string | null> = [];
    for (const block of [
      { type: "metric", measure: "avg_position", compare: true },
      { type: "line", measures: ["avg_position"], compare: true },
      { type: "table", measures: ["avg_position"], dimension: "date", limit: 10, sortDir: "asc" },
    ]) {
      const b = await comp.resolveCompetitorsBlock({ id: "b1", source: "competitors", period: "report", ...block } as unknown as DataBlock, { siteId: "c5", period, now: new Date("2027-01-20T09:00:00") });
      out.push("note" in b ? (b.note ?? null) : null);
    }
    return out;
  };

  it("périodes à cheval : note sous les variations", async () => {
    // Le tableau par semaine couvre ici les deux côtés de la rupture.
    for (const note of await notes({ start: "2026-12-21", end: "2027-01-03" })) expect(note).toContain("deux méthodes différentes");
    for (const note of (await notes({ start: "2026-12-28", end: "2027-01-03" })).slice(0, 2)) expect(note).toContain("deux méthodes différentes");
  });

  it("après la rupture : aucune note", async () => {
    for (const note of await notes({ start: "2027-01-11", end: "2027-01-17" })) expect(note ?? "").not.toContain("méthodes");
  });
});

describe("nombre", () => {
  it("part de voix du site : fraction, avec comparaison à la dernière semaine de la période précédente", async () => {
    const m = await resolve("c1", { type: "metric", measure: "share_of_voice", compare: true });
    if (m.type !== "metric") throw new Error("type");
    expect(m.value).toBeCloseTo(site / (site + a + b), 2);
    // 31 août : site 5 et 12 ; conc-a 4 ; rien d'autre
    const before = ctrAt(5) + ctrAt(12);
    expect(m.previous).toBeCloseTo(before / (before + ctrAt(4)), 2);
    expect(m.change?.direction).toBeDefined();
    expect(m.note).toContain("21 sept. 2026");
  });

  it("mots-clés où un concurrent devance le site (sous-domaines compris)", async () => {
    const m = await resolve("c1", { type: "metric", measure: "keywords_ahead", compare: true });
    if (m.type !== "metric") throw new Error("type");
    expect(m.value).toBe(3);
    expect(m.previous).toBe(1);
    expect(m.change).toMatchObject({ abs: 2, direction: "up", good: false });
  });

  it("position moyenne du site, non classé = 100", async () => {
    const m = await resolve("c1", { type: "metric", measure: "avg_position", compare: false });
    if (m.type !== "metric") throw new Error("type");
    expect(m.value).toBeCloseTo((2 + 14 + 100) / 3, 1);
  });

  it("semaine sans résultats détaillés : part de voix et comparaison inconnues (null), pas 0 ni 100 %", async () => {
    const period = { start: "2026-09-07", end: "2026-09-20" };
    const share = await resolve("c1", { type: "metric", measure: "share_of_voice", compare: false }, period);
    const ahead = await resolve("c1", { type: "metric", measure: "keywords_ahead", compare: false }, period);
    const position = await resolve("c1", { type: "metric", measure: "avg_position", compare: false }, period);
    if (share.type !== "metric" || ahead.type !== "metric" || position.type !== "metric") throw new Error("type");
    expect(share.value).toBeNull();
    expect(share.note).toContain("résultats détaillés");
    expect(ahead.value).toBeNull();
    expect(position.value).not.toBeNull();
  });
});

describe("courbe", () => {
  it("une valeur par semaine, null pour les semaines sans résultats détaillés", async () => {
    const l = await resolve("c1", { type: "line", measures: ["share_of_voice", "avg_position"], compare: true });
    if (l.type !== "line") throw new Error("type");
    const [share, position] = l.series;
    expect(share.points.map((p) => p.date)).toEqual(["2026-09-07", "2026-09-14", "2026-09-21"]);
    expect(share.points.map((p) => p.value === null)).toEqual([true, true, false]);
    expect(position.points.map((p) => p.value === null)).toEqual([false, false, false]);
    expect(share.previousPoints?.map((p) => p.value === null)).toEqual([true, true, false]);
  });
});

describe("tableau, barres, anneau", () => {
  it("par domaine : le site puis chaque concurrent ; parts de voix sommant 100 %", async () => {
    const t = await resolve("c1", { type: "table", dimension: "domain", measures: ["share_of_voice", "keywords_ahead", "avg_position"], sortBy: "share_of_voice", sortDir: "desc", limit: 10 });
    if (t.type !== "table") throw new Error("type");
    const byLabel = new Map(t.rows.map((r) => [r.label, r.values]));
    expect([...byLabel.keys()].sort()).toEqual(["c1.com (votre site)", "conc-a.com", "conc-b.com"]);
    const total = site + a + b;
    expect(byLabel.get("conc-a.com")?.[0]).toBeCloseTo(a / total, 2);
    expect(byLabel.get("conc-b.com")?.[0]).toBeCloseTo(b / total, 2);
    const sum = t.rows.reduce((s, r) => s + (r.values[0] ?? 0), 0);
    expect(sum).toBeCloseTo(1, 2);
    expect(byLabel.get("c1.com (votre site)")?.[1]).toBeNull();
    expect(byLabel.get("conc-a.com")?.[1]).toBe(2);
    expect(byLabel.get("conc-b.com")?.[1]).toBe(2);
    expect(byLabel.get("conc-a.com")?.[2]).toBeCloseTo((1 + 3 + 100) / 3, 1);
    // trié par part de voix décroissante
    const shares = t.rows.map((r) => r.values[0] ?? -1);
    expect([...shares].sort((x, y) => y - x)).toEqual(shares);
  });

  it("tableau limité", async () => {
    const t = await resolve("c1", { type: "table", dimension: "domain", measures: ["keywords_ahead"], sortDir: "desc", limit: 1 });
    if (t.type !== "table") throw new Error("type");
    expect(t.rows).toHaveLength(1);
  });

  it("par mot-clé : 1 si un concurrent devance le site", async () => {
    const t = await resolve("c1", { type: "table", dimension: "keyword", measures: ["keywords_ahead", "avg_position"], sortBy: "avg_position", sortDir: "asc", limit: 5 });
    if (t.type !== "table") throw new Error("type");
    expect(t.rows).toEqual([
      { label: "k1", values: [1, 2] },
      { label: "k2", values: [1, 14] },
      { label: "k3", values: [1, null] },
    ]);
  });

  it("par semaine", async () => {
    const t = await resolve("c1", { type: "table", dimension: "date", measures: ["avg_position"], sortDir: "desc", limit: 5 });
    if (t.type !== "table") throw new Error("type");
    expect(t.rows).toHaveLength(3);
  });

  it("barres : les plus grandes valeurs ; anneau : « Autres » en dernier", async () => {
    const bar = await resolve("c1", { type: "bar", measure: "share_of_voice", dimension: "domain", limit: 2 });
    if (bar.type !== "bar") throw new Error("type");
    expect(bar.items).toHaveLength(2);
    expect(bar.items[0].value).toBeGreaterThanOrEqual(bar.items[1].value);
    const donut = await resolve("c1", { type: "donut", measure: "keywords_ahead", dimension: "keyword", limit: 2 });
    if (donut.type !== "donut") throw new Error("type");
    expect(donut.items).toEqual([
      { label: "k1", value: 1 },
      { label: "Autres", value: 2 },
    ]);
    expect(donut.total).toBe(3);
  });

  it("combinaison absurde : bloc vide avec note", async () => {
    const d = await resolve("c1", { type: "donut", measure: "keywords_ahead", dimension: "date", limit: 3 });
    expect(d.note).toContain("dates");
  });
});

describe("sans donnée et isolation", () => {
  it("aucun concurrent suivi : bloc vide avec note", async () => {
    const m = await resolve("c3", { type: "metric", measure: "share_of_voice", compare: true });
    expect(m).toMatchObject({ type: "metric", value: null, note: "Aucun concurrent n'est suivi pour ce site." });
    const t = await resolve("c3", { type: "table", dimension: "domain", measures: ["share_of_voice"], sortDir: "desc", limit: 5 });
    expect(t).toMatchObject({ type: "table", rows: [] });
  });

  it("site sans mot-clé suivi", async () => {
    const m = await resolve("c4", { type: "metric", measure: "keywords_ahead", compare: false });
    expect(m).toMatchObject({ type: "metric", value: null, note: "Aucun mot-clé n'est suivi pour ce site." });
  });

  it("période sans relevé hebdomadaire", async () => {
    const m = await resolve("c1", { type: "line", measures: ["share_of_voice"], compare: false }, { start: "2026-09-22", end: "2026-09-27" });
    expect(m.type).toBe("line");
    expect(m.note).toContain("chaque semaine");
  });

  it("les relevés et concurrents d'un autre site n'apparaissent jamais", async () => {
    const t = await resolve("c1", { type: "table", dimension: "domain", measures: ["share_of_voice"], sortDir: "desc", limit: 50 });
    if (t.type !== "table") throw new Error("type");
    expect(t.rows.map((r) => r.label)).not.toContain("conc-z.com");
    const k = await resolve("c1", { type: "table", dimension: "keyword", measures: ["avg_position"], sortDir: "asc", limit: 50 });
    if (k.type !== "table") throw new Error("type");
    expect(k.rows.map((r) => r.label)).not.toContain("intrus");
  });
});
