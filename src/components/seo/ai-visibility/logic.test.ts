import { describe, expect, it, vi } from "vitest";
import type { VisibilityMatrixRow, VisibilityRunDto } from "@/lib/seo/ai-visibility/api-types";
import { MAX_PROMPTS_PER_SITE } from "@/lib/seo/ai-visibility/types";
import {
  answersLabel,
  applyMatrixView,
  brandRankLabel,
  canAddPrompt,
  canResumeRun,
  canStartRun,
  cellInsightText,
  cellDescription,
  cellShortText,
  cellStateLabel,
  DEFAULT_MATRIX_VIEW,
  filterMatrixRows,
  formatAverageRank,
  formatScorePercent,
  formatSharePercent,
  formatUsd,
  historyToSeries,
  isPartialRun,
  resumeQuoteLabel,
  importSummary,
  mentionLabel,
  type MatrixView,
  modelLabelOf,
  overallSentence,
  promptCounterLabel,
  runProgress,
  runStateLabel,
  safeHttpUrl,
  sentimentSentence,
  sortMatrixRows,
  suggestionTemplateLabel,
  validatePersonaInput,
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
    expect(plain(cellDescription({ model: "m", state: "cited", kind: "source", sourceRank: 2, brandRank: null, sentiment: null, resultId: "x" }))).toBe("Cité dans les sources (source n° 2)");
    expect(cellDescription({ model: "m", state: "not_cited", kind: "none", sourceRank: null, brandRank: null, sentiment: null, resultId: "x" })).toBe("Non cité");
    expect(cellShortText({ model: "m", state: "cited", kind: "both", sourceRank: 1, brandRank: null, sentiment: null, resultId: "x" })).toBe("Cité · sources + texte");
    expect(cellShortText({ model: "m", state: "cited", kind: "text", sourceRank: null, brandRank: null, sentiment: null, resultId: "x" })).toBe("Cité · texte");
    expect(cellShortText({ model: "m", state: "cited", kind: "source", sourceRank: 3, brandRank: null, sentiment: null, resultId: "x" })).toBe("Cité · source 3");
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
  cells: states.map((state, i) => ({ model: `m${i}`, state, kind: state === "cited" ? "source" : "none", sourceRank: state === "cited" ? 1 : null, brandRank: null, sentiment: null, resultId: `${id}-${i}` })),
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
    expect(canStartRun({ ...base, prompts: [{ active: false }] }).reason).toContain("au moins une question active");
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
    expect(full.reason).toContain("50");
    expect(promptCounterLabel(8)).toBe("8/50");
  });
  it("résumé d'un import", () => {
    expect(importSummary({ added: 3, skippedDuplicates: 1, skippedNoRoom: 0 })).toBe("3 questions ajoutées, 1 doublon ignoré.");
    expect(importSummary({ added: 0, skippedDuplicates: 0, skippedNoRoom: 2 })).toBe("Aucune question ajoutée, 2 ignorées faute de place.");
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
    expect(validatePromptInput("quelle agence seo choisir a abidjan", existing)).toEqual({ ok: false, message: "Cette question existe déjà." });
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

describe("rang de la marque, tonalité estimée et filtres", () => {
  it("libellés : la tonalité est toujours présentée comme une estimation", () => {
    expect(sentimentSentence("positive")).toBe("Tonalité estimée : positive");
    expect(sentimentSentence("negative")).toBe("Tonalité estimée : négative");
    expect(sentimentSentence("neutral")).toBe("Tonalité estimée : neutre");
    expect(sentimentSentence(null)).toBe("Tonalité estimée : non évaluée");
    expect(plain(brandRankLabel(2) ?? "")).toBe("n° 2");
    expect(brandRankLabel(null)).toBeNull();
    expect(brandRankLabel(0)).toBeNull();
    expect(formatAverageRank(1.75)).toBe("1,8");
    expect(formatAverageRank(null)).toBe("—");
  });
  it("texte complémentaire d'une cellule : rien pour une ancienne donnée", () => {
    expect(cellInsightText({ brandRank: null, sentiment: null })).toBeNull();
    expect(plain(cellInsightText({ brandRank: 1, sentiment: "positive" }) ?? "")).toBe("Rang n° 1 · tonalité estimée : positive");
    // Tonalité stockée mais marque non nommée dans le texte (pas de rang) : aucune tonalité affichée.
    expect(cellInsightText({ brandRank: null, sentiment: "neutral" })).toBeNull();
    expect(plain(cellInsightText({ brandRank: 2, sentiment: null }) ?? "")).toBe("Rang n° 2");
  });
  const cell = (state: "cited" | "not_cited" | "failed" | "pending", kind: "none" | "text" | "source" | "both", sentiment: "positive" | "neutral" | "negative" | null = null) => ({
    model: "m", state, kind, sourceRank: null, brandRank: sentiment ? 1 : null, sentiment, resultId: "r",
  });
  const mrows: VisibilityMatrixRow[] = [
    { promptId: "a", promptText: "Invite A", active: true, cells: [cell("cited", "text", "positive"), cell("not_cited", "none")] },
    { promptId: "b", promptText: "Invite B", active: true, cells: [cell("cited", "source"), cell("cited", "both", "negative")] },
    { promptId: "c", promptText: "Invite C", active: true, cells: [cell("pending", "none"), cell("failed", "none")] },
    { promptId: "d", promptText: "Invite D", active: true, cells: [cell("cited", "source")] },
  ];
  const ids = (v: Partial<MatrixView>) => filterMatrixRows(mrows, { ...DEFAULT_MATRIX_VIEW, ...v }).map((r) => r.promptId);
  it("filtre par tonalité estimée", () => {
    expect(ids({ sentiment: "positive" })).toEqual(["a"]);
    expect(ids({ sentiment: "negative" })).toEqual(["b"]);
    expect(ids({ sentiment: "neutral" })).toEqual([]);
    expect(ids({ sentiment: "all" })).toEqual(["a", "b", "c", "d"]);
  });

  it("filtre par tonalité : une cellule sans marque nommée (sans rang) n'a pas de tonalité", () => {
    const orphan = { model: "m", state: "cited" as const, kind: "source" as const, sourceRank: 1, brandRank: null, sentiment: "positive" as const, resultId: "r" };
    const rows = [{ promptId: "z", promptText: "z", active: true, cells: [orphan] }] as unknown as Parameters<typeof filterMatrixRows>[0];
    expect(filterMatrixRows(rows, { ...DEFAULT_MATRIX_VIEW, sentiment: "positive" })).toEqual([]);
    expect(filterMatrixRows(rows, { ...DEFAULT_MATRIX_VIEW, sentiment: "all" })).toHaveLength(1);
  });
  it("filtre marque citée / non citée dans le texte (d'après le type de mention, valable pour les anciennes données)", () => {
    expect(ids({ textMention: "in_text" })).toEqual(["a", "b"]);
    expect(ids({ textMention: "not_in_text" })).toEqual(["a", "b", "d"]);
  });
  it("filtres combinés avec le statut ; appelable sans les nouveaux champs", () => {
    expect(ids({ sentiment: "negative", status: "not_cited" })).toEqual([]);
    expect(filterMatrixRows(mrows, { query: "", status: "all", hideInactive: false })).toHaveLength(4);
  });
  it("profil de l'internaute : validé comme côté serveur", () => {
    expect(validatePersonaInput("  un   acheteur ")).toEqual({ ok: true, persona: "un acheteur" });
    expect(validatePersonaInput("   ")).toEqual({ ok: true, persona: null });
    expect(validatePersonaInput("x".repeat(121))).toMatchObject({ ok: false, message: expect.stringContaining("120") });
  });
  it("libellés des gabarits de propositions", () => {
    expect(suggestionTemplateLabel("compare")).toBe("Comparatif");
    expect(suggestionTemplateLabel("price")).toBe("Prix");
  });
});

describe("message d'une cellule en échec", () => {
  const cell = (error?: string | null) => ({ model: "m", state: "failed" as const, kind: "none" as const, sourceRank: null, brandRank: null, sentiment: null, resultId: "r", error });
  it("dit que le modèle est indisponible chez le fournisseur (404)", () => {
    expect(cellShortText(cell("Modèle indisponible chez le fournisseur (HTTP 404).")).toString()).toBe("Échec : modèle indisponible chez le fournisseur");
    expect(cellDescription(cell("Le fournisseur a répondu HTTP 404."))).toBe("Échec : modèle indisponible chez le fournisseur");
  });
  it("donne la raison connue, bornée, ou « Échec » seul", () => {
    expect(cellShortText(cell("Le fournisseur n'a pas répondu à temps."))).toBe("Échec : Le fournisseur n'a pas répondu à temps");
    expect(cellShortText(cell("x".repeat(300))).length).toBeLessThan(110);
    expect(cellShortText(cell(null))).toBe("Échec");
    expect(cellShortText(cell(undefined))).toBe("Échec");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(cellShortText(cell("Réponse inattendue du fournisseur d'IA (statut 422). Détail du fournisseur : Anthropic returned an error"))).toBe("Échec");
    warn.mockRestore();
  });
});
