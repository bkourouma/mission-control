import { describe, expect, it } from "vitest";
import type { StoredRun } from "./ports";
import { parseStoredReport, serializeReport, toOriginalityRun, toRunSummary } from "./run-mapper";
import { EXCERPT_MAX, MAX_SOURCES, type OriginalityReport } from "./types";

const report: OriginalityReport = {
  score: 72,
  level: "watch",
  wordCount: 500,
  copiedWordCount: 140,
  sources: [{ id: "s1", kind: "COMPETITOR", label: "Page", url: "https://a.test", documentId: null, position: 2, wordCount: 900 }],
  sourcesCompared: 12,
  passages: [{ start: 0, end: 40, wordCount: 9, sourceId: "s1", excerpt: "extrait" }],
  repeats: [{ start: 50, end: 90, wordCount: 8, occurrences: 2 }],
  failures: [{ url: "https://b.test", reason: "Page illisible" }],
};

const row = (extra: Partial<StoredRun> = {}): StoredRun => ({
  id: "r1",
  documentId: "d1",
  contentHash: "h1",
  score: 72,
  level: "watch",
  costUsd: 0.02,
  fromCache: false,
  report: serializeReport(report),
  createdAt: new Date("2026-03-01T10:00:00Z"),
  ...extra,
});

describe("run-mapper", () => {
  it("aller-retour du rapport", () => {
    expect(parseStoredReport(serializeReport(report))).toEqual(report);
  });

  it("rapport corrompu ou invalide : null", () => {
    expect(parseStoredReport("pas du json")).toBeNull();
    expect(parseStoredReport("{}")).toBeNull();
    expect(parseStoredReport(JSON.stringify({ ...report, score: 101 }))).toBeNull();
    expect(parseStoredReport(JSON.stringify({ ...report, score: 50.5 }))).toBeNull();
    expect(parseStoredReport(JSON.stringify({ ...report, level: "great" }))).toBeNull();
    expect(toOriginalityRun(row({ report: "[" }), "h1")).toBeNull();
  });

  it("borne tableaux et extraits", () => {
    const big: OriginalityReport = {
      ...report,
      sources: Array.from({ length: MAX_SOURCES + 5 }, (_, i) => ({ ...report.sources[0], id: `s${i}` })),
      passages: Array.from({ length: 2100 }, () => ({ ...report.passages[0], excerpt: "x".repeat(EXCERPT_MAX + 50) })),
      repeats: Array.from({ length: 600 }, () => report.repeats[0]),
      failures: Array.from({ length: 80 }, () => report.failures[0]),
    };
    const out = parseStoredReport(JSON.stringify(big));
    expect(out?.sources).toHaveLength(MAX_SOURCES);
    expect(out?.passages).toHaveLength(2000);
    expect(out?.passages[0].excerpt).toHaveLength(EXCERPT_MAX);
    expect(out?.repeats).toHaveLength(500);
    expect(out?.failures).toHaveLength(50);
  });

  it("stale : vrai, faux, inconnu", () => {
    expect(toOriginalityRun(row(), "autre")?.stale).toBe(true);
    expect(toOriginalityRun(row(), "h1")?.stale).toBe(false);
    expect(toOriginalityRun(row(), null)?.stale).toBe(false);
    expect(toRunSummary(row(), "autre")?.stale).toBe(true);
    expect(toRunSummary(row(), null)?.stale).toBe(false);
  });

  it("run complet et résumé", () => {
    const run = toOriginalityRun(row(), "h1");
    expect(run).toMatchObject({ id: "r1", documentId: "d1", createdAt: "2026-03-01T10:00:00.000Z", contentHash: "h1", costUsd: 0.02, report });
    expect(toRunSummary(row(), "h1")).toEqual({
      id: "r1",
      createdAt: "2026-03-01T10:00:00.000Z",
      score: 72,
      level: "watch",
      costUsd: 0.02,
      fromCache: false,
      stale: false,
    });
  });

  it("niveau inconnu : résumé null", () => {
    expect(toRunSummary(row({ level: "excellent" }), "h1")).toBeNull();
  });
});

describe("run-mapper : reformulations", () => {
  const para = { start: 10, end: 60, wordCount: 9, sourceId: "s1", excerpt: "phrase de la source", confidence: 88 };
  const analysis = { checked: true, pairsJudged: 3, costUsd: 0.01, message: null };

  it("ancien relevé sans reformulations : relu à l'identique, sans clé paraphrases ni paraphraseAnalysis", () => {
    const out = parseStoredReport(serializeReport(report));
    expect(out).toEqual(report);
    expect(out && "paraphrases" in out).toBe(false);
    expect(out && "paraphraseAnalysis" in out).toBe(false);
    expect(Object.keys(out ?? {}).sort()).toEqual(Object.keys(report).sort());
  });

  it("relevé avec reformulations : aller-retour", () => {
    const withPara = { ...report, paraphrases: [para], paraphraseAnalysis: analysis };
    expect(parseStoredReport(serializeReport(withPara))).toEqual(withPara);
    const run = toOriginalityRun(row({ report: serializeReport(withPara) }), "h1");
    expect(run?.report.paraphrases).toEqual([para]);
    expect(run?.report.paraphraseAnalysis).toEqual(analysis);
  });

  it("analyse seule (indisponible, sans passages) acceptée ; passages vides acceptés", () => {
    const unavailable = { checked: false, pairsJudged: 0, costUsd: 0, message: "IA absente." };
    expect(parseStoredReport(JSON.stringify({ ...report, paraphraseAnalysis: unavailable }))).toEqual({ ...report, paraphraseAnalysis: unavailable });
    expect(parseStoredReport(JSON.stringify({ ...report, paraphrases: [] }))?.paraphrases).toEqual([]);
  });

  it("reformulations invalides : relevé illisible (null)", () => {
    for (const bad of [
      { ...para, confidence: 101 },
      { ...para, confidence: 70.5 },
      { ...para, confidence: -1 },
      { ...para, start: -1 },
      { ...para, sourceId: 3 },
    ]) {
      expect(parseStoredReport(JSON.stringify({ ...report, paraphrases: [bad] }))).toBeNull();
    }
    expect(parseStoredReport(JSON.stringify({ ...report, paraphraseAnalysis: { ...analysis, costUsd: -1 } }))).toBeNull();
    expect(parseStoredReport(JSON.stringify({ ...report, paraphraseAnalysis: { checked: true } }))).toBeNull();
    expect(parseStoredReport(JSON.stringify({ ...report, paraphrases: "x" }))).toBeNull();
  });

  it("borne le nombre de reformulations (200) et la longueur des extraits", () => {
    const many = Array.from({ length: 250 }, () => ({ ...para, excerpt: "y".repeat(EXCERPT_MAX + 40) }));
    const out = parseStoredReport(JSON.stringify({ ...report, paraphrases: many }));
    expect(out?.paraphrases).toHaveLength(200);
    expect(out?.paraphrases?.[0]?.excerpt).toHaveLength(EXCERPT_MAX);
  });
});
