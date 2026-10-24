import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { DataBlock } from "../types";
import type { ResolveContext, ResolvedBlock } from "./types";

/**
 * Blocs « Originalité » contre une VRAIE base SQLite temporaire (migrations réelles) : dernier relevé de chaque texte,
 * dernier scan terminé des pages, absence de donnée, aucun extrait en sortie.
 */

let dir: string;
let db: typeof import("@/lib/db");
let mod: typeof import("./originality");
let helpers: typeof import("./helpers");

const PERIOD = { start: "2026-09-01", end: "2026-09-30" };
const at = (month: number, day: number) => new Date(2026, month - 1, day, 12, 0, 0);
const ctxOf = (siteId: string): ResolveContext => ({ siteId, period: PERIOD, now: at(10, 5) });
const SECRET = "EXTRAIT-CONFIDENTIEL-A-NE-JAMAIS-SORTIR";
const XSS = "<script>alert(1)</script> Texte";

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-rep-orig-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  mod = await import("./originality");
  helpers = await import("./helpers");
  for (const id of ["A", "B", "C", "E"]) await db.prisma.site.create({ data: { id, name: id, domain: `${id}.com`, scopeValue: `${id}.com` } });

  const doc = (id: string, siteId: string, title: string) =>
    db.prisma.seoWritingDocument.create({ data: { id, siteId, siteDomain: `${siteId}.com`, keyword: `mot-${id}`, title } });
  const run = (documentId: string, score: number, level: string, createdAt: Date, report: string) =>
    db.prisma.seoOriginalityRun.create({ data: { documentId, contentHash: `h-${documentId}-${score}`, score, level, report, createdAt } });
  const passages = (n: number) => JSON.stringify({ score: 0, passages: Array.from({ length: n }, (_, i) => ({ start: i, end: i + 5, wordCount: 9, sourceId: "s1", excerpt: SECRET })), sources: [] });

  await doc("d1", "A", "Guide A");
  await run("d1", 40, "low", at(9, 1), passages(7)); // ancien relevé : ignoré
  await run("d1", 70, "watch", at(9, 20), passages(3));
  await doc("d2", "A", XSS);
  await run("d2", 90, "good", at(9, 10), passages(0));
  await doc("d3", "A", "T".repeat(200));
  await run("d3", 50, "inconnu", at(9, 12), "ceci n'est pas du JSON"); // niveau inconnu : déduit de la note
  await doc("d4", "A", "Sans relevé");
  await doc("d5", "B", "Texte de l'autre site");
  await run("d5", 10, "low", at(9, 12), passages(9));

  const scan = (id: string, siteId: string, status: string, startedAt: Date) => db.prisma.seoPageOriginalityScan.create({ data: { id, siteId, status, origin: "MANUAL", startedAt } });
  const page = (scanId: string, url: string, score: number | null, level: string | null, duplicates: string) =>
    db.prisma.seoPageOriginality.create({ data: { scanId, url, title: "TITRE-PAGE-CONFIDENTIEL", score, level, duplicates, contentHash: "h" } });
  const dup = (n: number) => JSON.stringify(Array.from({ length: n }, () => ({ url: "https://autre.example/x", excerpt: SECRET, wordCount: 30 })));
  await scan("s-old", "A", "DONE", at(8, 1));
  await page("s-old", "https://a.com/ancienne", 5, "low", dup(9));
  await scan("s-new", "A", "DONE", at(9, 15));
  await page("s-new", "https://a.com/a", 80, "watch", dup(2));
  await page("s-new", "https://a.com/b", 60, "watch", "[]");
  await page("s-new", "https://a.com/c", null, null, "[]"); // page illisible : non comptée
  await page("s-new", "https://a.com/d", 90, null, "pas du JSON");
  await scan("s-run", "A", "RUNNING", at(9, 28)); // en cours : ignoré
  await page("s-run", "https://a.com/en-cours", 1, "low", dup(5));
  await scan("s-empty", "C", "DONE", at(9, 5));
  await scan("s-failed", "E", "FAILED", at(9, 5));
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});
afterEach(() => vi.restoreAllMocks());

const metric = (measure: string): DataBlock => ({ type: "metric", id: "m", source: "originality", period: "report", measure, compare: true });
const tableBlock = (dimension: string, measures: string[], sortBy: string, sortDir: "asc" | "desc" = "desc"): DataBlock => ({
  type: "table", id: "t", source: "originality", period: "report", dimension, measures, sortBy, sortDir, limit: 10,
});
const asType = <T extends ResolvedBlock["type"]>(b: ResolvedBlock, type: T) => {
  expect(b.type).toBe(type);
  return b as Extract<ResolvedBlock, { type: T }>;
};

describe("fonctions pures", () => {
  const texts = [
    { label: "a", score: 70, level: "watch" as const, passages: 3 },
    { label: "b", score: 55, level: "low" as const, passages: null },
    { label: "c", score: 90, level: "good" as const, passages: 1 },
  ];
  const pages = [
    { label: "p1", score: 80, level: "watch" as const, duplicates: 2 },
    { label: "p2", score: 60, level: "watch" as const, duplicates: 0 },
  ];

  it("mesures de textes", () => {
    expect(mod.originalityMeasure("avg_score", texts, pages)).toBe(72);
    expect(mod.originalityMeasure("texts_analyzed", texts, pages)).toBe(3);
    expect(mod.originalityMeasure("texts_below_60", texts, pages)).toBe(1);
    expect(mod.originalityMeasure("passages_copied", texts, pages)).toBe(4); // le relevé illisible n'est pas compté
    expect(mod.originalityMeasure("passages_copied", [texts[1]], pages)).toBeNull();
  });
  it("mesures de pages", () => {
    expect(mod.originalityMeasure("pages_analyzed", texts, pages)).toBe(2);
    expect(mod.originalityMeasure("pages_with_duplicates", texts, pages)).toBe(1);
    expect(mod.originalityMeasure("page_avg_score", texts, pages)).toBe(70);
    expect(mod.originalityMeasure("page_duplicates", texts, pages)).toBe(2);
  });
  it("sans élément : null (jamais 0), sauf les comptes d'éléments analysés", () => {
    for (const m of ["avg_score", "texts_below_60", "passages_copied", "pages_with_duplicates", "page_avg_score", "page_duplicates"]) expect(mod.originalityMeasure(m, [], []), m).toBeNull();
    expect(mod.originalityMeasure("texts_analyzed", [], [])).toBe(0);
    expect(mod.originalityMeasure("inconnue", texts, pages)).toBeNull();
  });
  it("niveaux, passages et doublons tolérants", () => {
    expect([mod.levelOfScore(85), mod.levelOfScore(84), mod.levelOfScore(60), mod.levelOfScore(59)]).toEqual(["good", "watch", "watch", "low"]);
    expect([mod.countPassages(null), mod.countPassages("x"), mod.countPassages("{}"), mod.countPassages('{"passages":{}}'), mod.countPassages('{"passages":[1,2]}')]).toEqual([null, null, null, null, 2]);
    expect([mod.countDuplicates(null), mod.countDuplicates("x"), mod.countDuplicates('{"a":1}'), mod.countDuplicates("[1,2,3]")]).toEqual([0, 0, 0, 3]);
  });
});

describe("sans donnée", () => {
  it("nombres : null et note propre, jamais 0", async () => {
    const text = asType(await mod.resolveOriginalityBlock(metric("avg_score"), ctxOf("E")), "metric");
    expect([text.value, text.previous, text.change, text.note]).toEqual([null, null, null, mod.NO_TEXT_NOTE]);
    const count = asType(await mod.resolveOriginalityBlock(metric("texts_analyzed"), ctxOf("E")), "metric");
    expect([count.value, count.note]).toEqual([null, "Donnée non disponible : aucun texte n'a encore été analysé pour l'originalité."]);
    const page = asType(await mod.resolveOriginalityBlock(metric("pages_analyzed"), ctxOf("E")), "metric");
    expect([page.value, page.note]).toEqual([null, "Donnée non disponible : aucune analyse des pages publiées n'a encore été terminée."]); // le scan « échoué » ne compte pas
  });
  it("tableaux et anneaux : listes vides avec la note", async () => {
    const t = asType(await mod.resolveOriginalityBlock(tableBlock("document", ["avg_score", "passages_copied"], "avg_score", "asc"), ctxOf("E")), "table");
    expect([t.rows, t.note]).toEqual([[], mod.NO_TEXT_NOTE]);
    const p = asType(await mod.resolveOriginalityBlock(tableBlock("page", ["page_duplicates"], "page_duplicates"), ctxOf("E")), "table");
    expect([p.rows, p.note]).toEqual([[], mod.NO_PAGE_SCAN_NOTE]);
    const d = asType(await mod.resolveOriginalityBlock({ type: "donut", id: "d", source: "originality", period: "report", measure: "texts_analyzed", dimension: "level", limit: 3 }, ctxOf("E")), "donut");
    expect([d.items, d.total, d.note]).toEqual([[], 0, mod.NO_TEXT_NOTE]);
  });
  it("un scan terminé sans page notée : 0 page, note moyenne null", async () => {
    const n = asType(await mod.resolveOriginalityBlock(metric("pages_analyzed"), ctxOf("C")), "metric");
    expect(n.value).toBe(0);
    const avg = asType(await mod.resolveOriginalityBlock(metric("page_avg_score"), ctxOf("C")), "metric");
    expect(avg.value).toBeNull();
  });
  it("courbe : bloc vide avec la note d'absence d'évolution", async () => {
    const line = asType(await mod.resolveOriginalityBlock({ type: "line", id: "l", source: "originality", period: "report", measures: ["avg_score", "texts_analyzed"], compare: false }, ctxOf("A")), "line");
    expect(line.note).toBe("Cette source n'a pas d'évolution dans le temps.");
    expect(line.series).toHaveLength(2);
    expect(line.series.every((s) => s.points.length === 0)).toBe(true);
  });
  it("lecture impossible : note d'indisponibilité", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(db.prisma.seoWritingDocument, "findMany").mockRejectedValue(new Error("base indisponible"));
    const m = asType(await mod.resolveOriginalityBlock(metric("avg_score"), ctxOf("A")), "metric");
    expect([m.value, m.note]).toEqual([null, helpers.UNAVAILABLE_NOTE]);
  });
});

describe("textes : dernier relevé de chaque document du site", () => {
  it("nombres", async () => {
    const get = async (m: string) => asType(await mod.resolveOriginalityBlock(metric(m), ctxOf("A")), "metric");
    const avg = await get("avg_score");
    expect([avg.value, avg.previous, avg.change]).toEqual([70, null, null]); // (70 + 90 + 50) / 3 ; l'ancien relevé de d1 (40) est ignoré
    expect(avg.note).toBe(mod.CURRENT_TEXT_NOTE);
    expect((await get("texts_analyzed")).value).toBe(3); // d4 sans relevé, d5 d'un autre site
    expect((await get("texts_below_60")).value).toBe(1);
    expect((await get("passages_copied")).value).toBe(3); // 3 + 0 ; le relevé illisible n'est pas compté
  });
  it("tableau des textes les moins originaux, sans aucun extrait", async () => {
    const t = asType(await mod.resolveOriginalityBlock(tableBlock("document", ["avg_score", "passages_copied"], "avg_score", "asc"), ctxOf("A")), "table");
    expect(t.rows.map((r) => r.values)).toEqual([[50, null], [70, 3], [90, 0]]);
    expect(t.rows[1].label).toBe("Guide A");
    expect(t.rows[2].label).toBe(XSS); // le libellé est brut ici : l'échappement se fait au rendu
    expect(t.rows[0].label.length).toBeLessThanOrEqual(120);
    expect(t.rows[0].label.endsWith("…")).toBe(true);
    const json = JSON.stringify(t);
    expect(json).not.toContain(SECRET);
    expect(json).not.toContain("Texte de l'autre site");
  });
  it("tri décroissant et limite", async () => {
    const t = asType(await mod.resolveOriginalityBlock({ ...tableBlock("document", ["avg_score"], "avg_score", "desc"), limit: 2 } as DataBlock, ctxOf("A")), "table");
    expect(t.rows.map((r) => r.values[0])).toEqual([90, 70]);
  });
  it("répartition par niveau", async () => {
    const d = asType(await mod.resolveOriginalityBlock({ type: "donut", id: "d", source: "originality", period: "report", measure: "texts_analyzed", dimension: "level", limit: 3 }, ctxOf("A")), "donut");
    expect(d.items.map((i) => i.label).sort()).toEqual(["Bon", "Faible", "À surveiller"].sort());
    expect(d.items.every((i) => i.value === 1)).toBe(true);
    expect(d.total).toBe(3);
  });
  it("les mesures de pages sont vides sur une ligne de texte", async () => {
    const t = asType(await mod.resolveOriginalityBlock(tableBlock("document", ["avg_score", "page_duplicates"], "avg_score", "asc"), ctxOf("A")), "table");
    expect(t.rows.every((r) => r.values[1] === null)).toBe(true);
  });
});

describe("pages : dernier scan terminé", () => {
  it("nombres", async () => {
    const get = async (m: string) => asType(await mod.resolveOriginalityBlock(metric(m), ctxOf("A")), "metric");
    expect((await get("pages_analyzed")).value).toBe(3); // la page sans note, le scan en cours et l'ancien scan sont écartés
    expect((await get("pages_with_duplicates")).value).toBe(1);
    expect((await get("page_avg_score")).value).toBe(77);
    expect((await get("page_duplicates")).value).toBe(2);
    expect((await get("page_duplicates")).note).toBe(mod.CURRENT_PAGE_NOTE);
  });
  it("tableau des pages avec doublons, sans extrait ni titre", async () => {
    const t = asType(await mod.resolveOriginalityBlock(tableBlock("page", ["page_duplicates", "page_avg_score"], "page_duplicates"), ctxOf("A")), "table");
    expect(t.rows[0]).toEqual({ label: "https://a.com/a", values: [2, 80] });
    expect(t.rows).toHaveLength(3);
    const json = JSON.stringify(t);
    expect(json).not.toContain(SECRET);
    expect(json).not.toContain("TITRE-PAGE-CONFIDENTIEL");
    expect(json).not.toContain("ancienne");
    expect(json).not.toContain("en-cours");
  });
  it("niveau d'une page : stocké, sinon déduit de la note", async () => {
    const t = asType(await mod.resolveOriginalityBlock(tableBlock("level", ["pages_analyzed"], "pages_analyzed"), ctxOf("A")), "table");
    const byLabel = Object.fromEntries(t.rows.map((r) => [r.label, r.values[0]]));
    expect(byLabel).toEqual({ Bon: 1, "À surveiller": 2, Faible: 0 }); // /d : note 90, niveau absent, donc « Bon »
  });
});
