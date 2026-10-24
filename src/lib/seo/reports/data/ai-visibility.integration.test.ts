import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { DataBlock } from "../types";
import type { ResolveContext, ResolvedBlock } from "./types";

/** Blocs « Visibilité dans les IA » contre une VRAIE base SQLite temporaire : dernier relevé terminé, réponses réussies seulement. */

let dir: string;
let db: typeof import("@/lib/db");
let mod: typeof import("./ai-visibility");
let helpers: typeof import("./helpers");

const PERIOD = { start: "2026-09-01", end: "2026-09-30" };
const at = (month: number, day: number) => new Date(2026, month - 1, day, 12, 0, 0);
const ctxOf = (siteId: string): ResolveContext => ({ siteId, period: PERIOD, now: at(10, 5) });
const SECRET = "EXTRAIT-DE-REPONSE-CONFIDENTIEL";

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-rep-ai-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  mod = await import("./ai-visibility");
  helpers = await import("./helpers");
  for (const id of ["A", "B", "E"]) await db.prisma.site.create({ data: { id, name: id, domain: `${id}.com`, scopeValue: `${id}.com` } });

  const run = (id: string, siteId: string, state: string, startedAt: Date, finishedAt: Date | null) =>
    db.prisma.seoAiVisibilityRun.create({ data: { id, siteId, state, startedAt, finishedAt } });
  const result = (runId: string, promptText: string, model: string, cited: boolean, mentioned: boolean, state = "OK") =>
    db.prisma.seoAiVisibilityResult.create({ data: { runId, promptText, model, cited, mentioned, state, excerpt: SECRET, sources: `[{"url":"https://${SECRET}.example"}]` } });

  await run("r-old", "A", "DONE", at(8, 1), at(8, 1)); // ancien relevé terminé : ignoré
  await result("r-old", "Question ancienne", "m/ancien", true, true);
  await run("r-done", "A", "DONE", at(9, 10), at(9, 10));
  await result("r-done", "Quel est le meilleur outil ?", "openai/gpt", true, true);
  await result("r-done", "Quel est le meilleur outil ?", "google/gemini", false, true);
  await result("r-done", "Q".repeat(200), "openai/gpt", false, false);
  await result("r-done", "Q".repeat(200), "google/gemini", true, false);
  await result("r-done", "Question en échec", "openai/gpt", true, true, "FAILED"); // réponse en échec : ne compte pas
  await run("r-running", "A", "RUNNING", at(9, 25), null); // en cours : ignoré
  await result("r-running", "Question en cours", "m/cours", true, true);
  await run("r-stopped", "A", "STOPPED", at(9, 26), at(9, 26)); // arrêté : ignoré
  await result("r-stopped", "Question arrêtée", "m/arret", true, true);
  await run("r-b", "B", "DONE", at(9, 12), at(9, 12));
  await result("r-b", "Question du site B", "m/b", true, true);
  await run("r-empty", "E", "DONE", at(9, 12), at(9, 12)); // terminé sans aucune réponse exploitable
  await result("r-empty", "Q", "m/e", false, false, "FAILED");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});
afterEach(() => vi.restoreAllMocks());

const metric = (measure: string): DataBlock => ({ type: "metric", id: "m", source: "ai_visibility", period: "report", measure, compare: true });
const table = (dimension: string, measures: string[], sortBy: string): DataBlock => ({ type: "table", id: "t", source: "ai_visibility", period: "report", dimension, measures, sortBy, sortDir: "desc", limit: 10 });
const asType = <T extends ResolvedBlock["type"]>(b: ResolvedBlock, type: T) => {
  expect(b.type).toBe(type);
  return b as Extract<ResolvedBlock, { type: T }>;
};

describe("fonctions pures", () => {
  const answers = [
    { model: "a", prompt: "p1", cited: true, mentioned: true },
    { model: "a", prompt: "p2", cited: false, mentioned: true },
    { model: "b", prompt: "p1", cited: false, mentioned: false },
    { model: "b", prompt: "p2", cited: false, mentioned: false },
  ];
  it("taux de citation en fraction, comptes", () => {
    expect(mod.aiMeasure("citation_rate", answers)).toBe(0.25);
    expect(mod.aiMeasure("answers", answers)).toBe(4);
    expect(mod.aiMeasure("mentions", answers)).toBe(2);
  });
  it("sans réponse : taux null, comptes à zéro", () => {
    expect(mod.aiMeasure("citation_rate", [])).toBeNull();
    expect(mod.aiMeasure("answers", [])).toBe(0);
    expect(mod.aiMeasure("inconnue", answers)).toBeNull();
  });
  it("groupes par modèle et par question (bornée à 120 caractères)", () => {
    const byModel = mod.aiGroups("model", ["citation_rate", "answers"], answers);
    expect(byModel).toEqual([
      { label: "a", values: { citation_rate: 0.5, answers: 2 } },
      { label: "b", values: { citation_rate: 0, answers: 2 } },
    ]);
    const long = mod.aiGroups("prompt", ["answers"], [{ model: "a", prompt: "x".repeat(300), cited: false, mentioned: false }]);
    expect(long[0].label).toHaveLength(120);
  });
});

describe("sans relevé terminé", () => {
  it("nombres : null et note propre", async () => {
    const m = asType(await mod.resolveAiVisibilityBlock(metric("citation_rate"), ctxOf("Z")), "metric");
    expect([m.value, m.change, m.note]).toEqual([null, null, "Donnée non disponible : aucun relevé de visibilité dans les IA n'est terminé."]);
  });
  it("tableau vide avec la note", async () => {
    const t = asType(await mod.resolveAiVisibilityBlock(table("model", ["citation_rate"], "citation_rate"), ctxOf("Z")), "table");
    expect([t.rows, t.note]).toEqual([[], mod.NO_AI_RUN_NOTE]);
  });
  it("relevé terminé sans réponse exploitable : taux null, 0 réponse", async () => {
    const rate = asType(await mod.resolveAiVisibilityBlock(metric("citation_rate"), ctxOf("E")), "metric");
    expect(rate.value).toBeNull();
    const n = asType(await mod.resolveAiVisibilityBlock(metric("answers"), ctxOf("E")), "metric");
    expect(n.value).toBe(0);
  });
  it("courbe : bloc vide avec la note d'absence d'évolution", async () => {
    const line = asType(await mod.resolveAiVisibilityBlock({ type: "line", id: "l", source: "ai_visibility", period: "report", measures: ["answers"], compare: false }, ctxOf("A")), "line");
    expect([line.note, line.series[0].points]).toEqual(["Cette source n'a pas d'évolution dans le temps.", []]);
  });
  it("lecture impossible : note d'indisponibilité", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(db.prisma.seoAiVisibilityRun, "findFirst").mockRejectedValue(new Error("base indisponible"));
    const m = asType(await mod.resolveAiVisibilityBlock(metric("answers"), ctxOf("A")), "metric");
    expect([m.value, m.note]).toEqual([null, helpers.UNAVAILABLE_NOTE]);
  });
});

describe("dernier relevé terminé", () => {
  it("nombres du site A", async () => {
    const get = async (m: string) => asType(await mod.resolveAiVisibilityBlock(metric(m), ctxOf("A")), "metric");
    const rate = await get("citation_rate");
    expect([rate.value, rate.previous]).toEqual([0.5, null]); // 2 réponses citées sur 4 ; la réponse en échec ne compte pas
    expect((await get("answers")).value).toBe(4);
    expect((await get("mentions")).value).toBe(2);
    expect(rate.note).toBe(mod.CURRENT_AI_NOTE);
  });
  it("par modèle", async () => {
    const t = asType(await mod.resolveAiVisibilityBlock(table("model", ["citation_rate", "answers"], "answers"), ctxOf("A")), "table");
    expect(t.rows.map((r) => [r.label, r.values[0], r.values[1]]).sort()).toEqual([
      ["google/gemini", 0.5, 2],
      ["openai/gpt", 0.5, 2],
    ]);
  });
  it("par question, bornée, sans extrait ni source", async () => {
    const t = asType(await mod.resolveAiVisibilityBlock(table("prompt", ["answers", "mentions"], "answers"), ctxOf("A")), "table");
    expect(t.rows).toHaveLength(2);
    expect(t.rows.every((r) => r.label.length <= 120)).toBe(true);
    expect(t.rows.map((r) => r.label)).toContain("Quel est le meilleur outil ?");
    expect(t.rows.map((r) => r.label)).not.toContain("Question en échec");
    expect(JSON.stringify(t)).not.toContain(SECRET);
    expect(JSON.stringify(t)).not.toContain("Question du site B");
  });
  it("anneau des réponses par modèle", async () => {
    const d = asType(await mod.resolveAiVisibilityBlock({ type: "donut", id: "d", source: "ai_visibility", period: "report", measure: "answers", dimension: "model", limit: 4 }, ctxOf("A")), "donut");
    expect(d.total).toBe(4);
  });
});
