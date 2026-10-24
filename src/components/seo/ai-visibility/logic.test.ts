import { describe, expect, it } from "vitest";
import type { VisibilityMatrixRow, VisibilityRunDto } from "@/lib/seo/ai-visibility/api-types";
import { MAX_PROMPTS_PER_SITE } from "@/lib/seo/ai-visibility/types";
import {
  answersLabel,
  applyMatrixView,
  canAddPrompt,
  canResumeRun,
  canStartRun,
  cellDescription,
  cellShortText,
  cellStateLabel,
  DEFAULT_MATRIX_VIEW,
  filterMatrixRows,
  formatScorePercent,
  formatSharePercent,
  formatUsd,
  historyToSeries,
  isPartialRun,
  resumeQuoteLabel,
  importSummary,
  mentionLabel,
  modelLabelOf,
  overallSentence,
  promptCounterLabel,
  runProgress,
  runStateLabel,
  safeHttpUrl,
  sortMatrixRows,
  validatePromptInput,
} from "./logic";

const NB = /[  ]/g;
const plain = (s: string) => s.replace(NB, " ");

const run = (over: Partial<VisibilityRunDto> = {}): VisibilityRunDto => ({
  id: "r1", date: "2026-10-20T08:00:00.000Z", state: "STOPPED", models: ["a/b"], total: 12, succeeded: 7, failed: 0,
  estimatedCostUsd: 0.3, costUsd: 0.2, message: null, resumable: true, resumeEstimateUsd: 0.1, cancellable: false, ...over,
});
const base = { site: { id: "s", domain: "x.ci", archived: false }, ai: { configured: true, message: null }, prompts: [{ active: true }], activeRun: null as VisibilityRunDto | null };

describe("relevé partiel et reprise", () => {
  it("isPartialRun : tout état autre que DONE", () => {
    expect(isPartialRun(run({ state: "DONE" }))).toBe(false);
    for (const state of ["STOPPED", "FAILED", "RUNNING"] as const) expect(isPartialRun(run({ state }))).toBe(true);
    expect(isPartialRun(null)).toBe(false);
  });
  it("phrase du score précisée pour un relevé partiel", () => {
    expect(plain(overallSentence(40, true))).toBe("40 % des réponses obtenues citent votre site (relevé partiel)");
    expect(plain(overallSentence(40))).toBe("40 % des réponses citent votre site");
  });
  it("devis de reprise : manquantes et coût ; null sans estimation", () => {
    expect(plain(resumeQuoteLabel(run({ total: 12, succeeded: 7, resumeEstimateUsd: 0.14 }))!)).toMatch(/^Réponses manquantes : 5 · coût estimé au plus 0,14\s?\$$/);
    expect(resumeQuoteLabel(run({ resumeEstimateUsd: null }))).toBeNull();
  });
  it("historyToSeries : un seul point par jour, le dernier relevé du jour, ordre chronologique", () => {
    const s = historyToSeries([
      { runId: "c", date: "2026-10-20T16:00:00.000Z", percent: 60 },
      { runId: "a", date: "2026-10-13T08:00:00.000Z", percent: 30 },
      { runId: "b", date: "2026-10-20T08:00:00.000Z", percent: 50 },
      { runId: "d", date: "2026-10-20T18:00:00.000Z", percent: null },
    ]);
    expect(s.points).toEqual([{ date: "2026-10-13", value: 30 }, { date: "2026-10-20", value: 60 }]);
  });
});

describe("libellés", () => {
  it("états de relevé, mentions et cellules", () => {
    expect(runStateLabel("RUNNING")).toBe("En cours");
    expect(runStateLabel("STOPPED")).toBe("Interrompu");
    expect(mentionLabel("source")).toBe("Cité dans les sources");
    expect(mentionLabel("text")).toBe("Cité dans le texte");
    expect(mentionLabel("both")).toBe("Cité dans les sources et dans le texte");
    expect(mentionLabel("none")).toBe("Non cité");
    expect(cellStateLabel("failed")).toBe("Échec");
    expect(cellStateLabel("pending")).toBe("En attente");
  });

  it("description d'une cellule avec le rang de la source", () => {
    expect(plain(cellDescription({ model: "m", state: "cited", kind: "source", sourceRank: 2, resultId: "x" }))).toBe("Cité dans les sources (source n° 2)");
    expect(cellDescription({ model: "m", state: "not_cited", kind: "none", sourceRank: null, resultId: "x" })).toBe("Non cité");
    expect(cellShortText({ model: "m", state: "cited", kind: "both", sourceRank: 1, resultId: "x" })).toBe("Cité · sources + texte");
    expect(cellShortText({ model: "m", state: "cited", kind: "text", sourceRank: null, resultId: "x" })).toBe("Cité · texte");
    expect(cellShortText({ model: "m", state: "cited", kind: "source", sourceRank: 3, resultId: "x" })).toBe("Cité · source 3");
  });

  it("libellé de modèle : celui de l'aperçu, sinon calculé", () => {
    expect(modelLabelOf([{ id: "a/b", label: "Mon modèle" }], "a/b")).toBe("Mon modèle");
    expect(modelLabelOf([], "perplexity/sonar")).toBe("Perplexity Sonar");
  });
});

describe("mise en forme", () => {
  it("pourcentages, montants et nombres de réponses", () => {
    expect(plain(formatScorePercent(53.4))).toBe("53 %");
    expect(formatScorePercent(null)).toBe("—");
    expect(plain(formatSharePercent(33.33))).toBe("33,3 %");
    expect(formatSharePercent(null)).toBe("—");
    expect(plain(formatUsd(0.51))).toBe("0,51 $");
    expect(formatUsd(null)).toBe("—");
    expect(answersLabel(1)).toBe("1 réponse");
    expect(answersLabel(12)).toBe("12 réponses");
    expect(plain(overallSentence(53))).toBe("53 % des réponses citent votre site");
    expect(overallSentence(null)).toContain("Aucune réponse");
  });
});

describe("progression", () => {
  it("« 7 réponses sur 12 »", () => {
    expect(runProgress({ succeeded: 7, failed: 0, total: 12 })).toMatchObject({ done: 7, total: 12, percent: 58, label: "7 réponses sur 12" });
  });
  it("mentionne les échecs, borne les valeurs aberrantes", () => {
    expect(runProgress({ succeeded: 1, failed: 2, total: 6 }).label).toBe("1 réponse sur 6, dont 2 en échec");
    expect(runProgress({ succeeded: 99, failed: 0, total: 5 })).toMatchObject({ done: 5, percent: 100 });
    expect(runProgress({ succeeded: 0, failed: 0, total: 0 })).toMatchObject({ percent: 0 });
  });
  it("historique → série (points sans pourcentage ignorés, triés)", () => {
    const s = historyToSeries([
      { runId: "b", date: "2026-10-20T08:00:00.000Z", percent: 50 },
      { runId: "a", date: "2026-10-13T08:00:00.000Z", percent: 30 },
      { runId: "c", date: "2026-10-27T08:00:00.000Z", percent: null },
    ]);
    expect(s.points).toEqual([{ date: "2026-10-13", value: 30 }, { date: "2026-10-20", value: 50 }]);
  });
});

const row = (id: string, text: string, states: VisibilityMatrixRow["cells"][number]["state"][], active = true): VisibilityMatrixRow => ({
  promptId: id, promptText: text, active,
  cells: states.map((state, i) => ({ model: `m${i}`, state, kind: state === "cited" ? "source" : "none", sourceRank: state === "cited" ? 1 : null, resultId: `${id}-${i}` })),
});
const rows = [
  row("1", "Quelle agence choisir ?", ["cited", "cited", "not_cited"]),
  row("2", "Éditeur de logiciel", ["not_cited", "failed", "not_cited"]),
  row("3", "Zèbre et agence", ["pending", "pending", "pending"], false),
  row("4", "Audit complet", ["cited", "not_cited", "not_cited"]),
];

describe("tableau des réponses", () => {
  it("filtre par texte sans tenir compte des accents ni de la casse", () => {
    expect(filterMatrixRows(rows, { ...DEFAULT_MATRIX_VIEW, query: "editeur" }).map((r) => r.promptId)).toEqual(["2"]);
    expect(filterMatrixRows(rows, { ...DEFAULT_MATRIX_VIEW, query: "AGENCE" }).map((r) => r.promptId)).toEqual(["1", "3"]);
  });
  it("filtre par état et masque les invites désactivées", () => {
    expect(filterMatrixRows(rows, { ...DEFAULT_MATRIX_VIEW, status: "failed" }).map((r) => r.promptId)).toEqual(["2"]);
    expect(filterMatrixRows(rows, { ...DEFAULT_MATRIX_VIEW, status: "pending" }).map((r) => r.promptId)).toEqual(["3"]);
    expect(filterMatrixRows(rows, { ...DEFAULT_MATRIX_VIEW, hideInactive: true }).map((r) => r.promptId)).toEqual(["1", "2", "4"]);
  });
  it("trie par texte (accents français) ou par nombre de citations", () => {
    expect(sortMatrixRows(rows, "prompt", "asc").map((r) => r.promptId)).toEqual(["4", "2", "1", "3"]);
    expect(sortMatrixRows(rows, "cited", "desc").map((r) => r.promptId)).toEqual(["1", "4", "2", "3"]);
    expect(rows.map((r) => r.promptId)).toEqual(["1", "2", "3", "4"]); // l'entrée n'est pas modifiée
  });
  it("applique filtre et tri ensemble", () => {
    expect(applyMatrixView(rows, { ...DEFAULT_MATRIX_VIEW, status: "cited", sort: "cited", direction: "asc" }).map((r) => r.promptId)).toEqual(["4", "1"]);
  });
});

describe("règles des boutons", () => {
  it("lancer : site actif, IA configurée, au moins une invite active", () => {
    expect(canStartRun(base)).toEqual({ allowed: true, reason: null });
    expect(canStartRun({ ...base, site: { ...base.site, archived: true } }).reason).toContain("archivé");
    expect(canStartRun({ ...base, ai: { configured: false, message: null } }).reason).toContain("n'est pas configurée");
    expect(canStartRun({ ...base, ai: { configured: false, message: "Clé absente." } }).reason).toBe("Clé absente.");
    expect(canStartRun({ ...base, prompts: [{ active: false }] }).reason).toContain("au moins une invite active");
    expect(canStartRun({ ...base, activeRun: run({ state: "RUNNING" }) }).reason).toContain("déjà en cours");
  });
  it("reprendre : seulement un relevé interrompu et reprenable", () => {
    expect(canResumeRun({ ...base, activeRun: run() }).allowed).toBe(true);
    expect(canResumeRun({ ...base, activeRun: run({ resumable: false }) }).allowed).toBe(false);
    expect(canResumeRun({ ...base, activeRun: run({ state: "RUNNING" }) }).allowed).toBe(false);
    expect(canResumeRun({ ...base, activeRun: null }).allowed).toBe(false);
    expect(canResumeRun({ ...base, activeRun: run(), site: { ...base.site, archived: true } }).allowed).toBe(false);
    expect(canResumeRun({ ...base, activeRun: run(), ai: { configured: false, message: null } }).allowed).toBe(false);
  });
  it("ajout et import bloqués à la limite", () => {
    expect(canAddPrompt(MAX_PROMPTS_PER_SITE - 1).allowed).toBe(true);
    const full = canAddPrompt(MAX_PROMPTS_PER_SITE);
    expect(full.allowed).toBe(false);
    expect(full.reason).toContain("20");
    expect(promptCounterLabel(8)).toBe("8/20");
  });
  it("résumé d'un import", () => {
    expect(importSummary({ added: 3, skippedDuplicates: 1, skippedNoRoom: 0 })).toBe("3 invites ajoutées, 1 doublon ignoré.");
    expect(importSummary({ added: 0, skippedDuplicates: 0, skippedNoRoom: 2 })).toBe("Aucune invite ajoutée, 2 ignorées faute de place.");
  });
});

describe("saisie d'une invite", () => {
  it("accepte et normalise les espaces", () => {
    expect(validatePromptInput("  Quelle   agence choisir ?  ")).toEqual({ ok: true, text: "Quelle agence choisir ?" });
  });
  it("refuse un texte trop court, trop long ou vide", () => {
    expect(validatePromptInput("abc")).toMatchObject({ ok: false, message: expect.stringContaining("au moins 5") });
    expect(validatePromptInput("a".repeat(301))).toMatchObject({ ok: false, message: expect.stringContaining("300") });
    expect(validatePromptInput("   ")).toMatchObject({ ok: false });
  });
  it("refuse un doublon (accents et ponctuation ignorés) sauf l'invite modifiée elle-même", () => {
    const existing = [{ id: "p1", text: "Quelle agence SEO choisir à Abidjan ?" }];
    expect(validatePromptInput("quelle agence seo choisir a abidjan", existing)).toEqual({ ok: false, message: "Cette invite existe déjà." });
    expect(validatePromptInput("quelle agence seo choisir a abidjan", existing, "p1").ok).toBe(true);
  });
});

describe("adresses de sources", () => {
  it("n'accepte que http(s) sans identifiants", () => {
    expect(safeHttpUrl("https://exemple.com/a?b=1")).toBe("https://exemple.com/a?b=1");
    expect(safeHttpUrl("http://exemple.com")).toBe("http://exemple.com/");
    expect(safeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(safeHttpUrl("data:text/html,<b>x</b>")).toBeNull();
    expect(safeHttpUrl("https://user:pass@exemple.com")).toBeNull();
    expect(safeHttpUrl("pas une adresse")).toBeNull();
    expect(safeHttpUrl(null)).toBeNull();
  });
});
