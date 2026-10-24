import { describe, expect, it } from "vitest";
import { AI_USAGES } from "@/lib/seo/ai/types";
import {
  originalityQuoteSchema,
  originalityReportSchema,
  originalityRunSchema,
  paraphraseAnalysisSchema,
  paraphrasedPassageSchema,
  rewriteProposalSchema,
  rewriteQuoteRequestSchema,
  rewriteQuoteViewSchema,
  rewriteRequestSchema,
  rewriteResultSchema,
  runOriginalityRequestSchema,
} from "./schemas";
import { PARAPHRASE_MAX_PAIRS, PARAPHRASE_MIN_CONFIDENCE, PARAPHRASE_USAGE, REWRITE_MAX_PASSAGES, REWRITE_USAGE } from "./types";

const OLD_REPORT = {
  score: 92, level: "good", wordCount: 300, copiedWordCount: 10, sources: [], sourcesCompared: 3,
  passages: [{ start: 0, end: 40, wordCount: 8, sourceId: "s1", excerpt: "extrait" }], repeats: [], failures: [],
};
const PARAPHRASE = { start: 5, end: 60, wordCount: 10, sourceId: "s1", excerpt: "extrait", confidence: 80 };

describe("constantes du contrat de la phase 3", () => {
  it("ont les valeurs convenues et les usages IA existent", () => {
    expect([PARAPHRASE_MIN_CONFIDENCE, PARAPHRASE_MAX_PAIRS, REWRITE_MAX_PASSAGES]).toEqual([70, 30, 10]);
    expect(REWRITE_USAGE).toBe("rewrite");
    expect(PARAPHRASE_USAGE).toBe("paraphrase");
    expect(AI_USAGES).toContain(REWRITE_USAGE);
    expect(AI_USAGES).toContain(PARAPHRASE_USAGE);
  });
});

describe("rapport d'originalité : champs de paraphrase facultatifs", () => {
  it("accepte un ancien relevé (sans paraphrases) et le laisse tel quel", () => {
    const parsed = originalityReportSchema.parse(OLD_REPORT);
    expect(parsed.paraphrases).toBeUndefined();
    expect(parsed.paraphraseAnalysis).toBeUndefined();
    expect(Object.keys(parsed)).not.toContain("paraphrases");
  });

  it("accepte un relevé avec reformulations et analyse", () => {
    const parsed = originalityReportSchema.parse({
      ...OLD_REPORT,
      paraphrases: [PARAPHRASE],
      paraphraseAnalysis: { checked: true, pairsJudged: 12, costUsd: 0.004, message: null },
    });
    expect(parsed.paraphrases).toEqual([PARAPHRASE]);
    expect(parsed.paraphraseAnalysis).toEqual({ checked: true, pairsJudged: 12, costUsd: 0.004, message: null });
  });

  it("refuse une confiance hors 0-100 ou non entière, et une analyse incomplète", () => {
    expect(paraphrasedPassageSchema.safeParse({ ...PARAPHRASE, confidence: 101 }).success).toBe(false);
    expect(paraphrasedPassageSchema.safeParse({ ...PARAPHRASE, confidence: 70.5 }).success).toBe(false);
    expect(paraphraseAnalysisSchema.safeParse({ checked: true, pairsJudged: 1, costUsd: 0 }).success).toBe(false);
  });

  it("un relevé ancien reste valide dans OriginalityRun", () => {
    const run = { id: "r", documentId: "d", createdAt: "2026-10-24T00:00:00.000Z", contentHash: "h", costUsd: 0, fromCache: false, stale: false, report: OLD_REPORT };
    expect(originalityRunSchema.safeParse(run).success).toBe(true);
  });
});

describe("devis d'originalité : aiCostUsd facultatif", () => {
  const base = { pagesToRead: 10, serpCached: false, estimatedCostUsd: 0.005, siteDocuments: 2 };
  it("accepte un devis sans et avec aiCostUsd", () => {
    expect(originalityQuoteSchema.parse(base).aiCostUsd).toBeUndefined();
    expect(originalityQuoteSchema.parse({ ...base, aiCostUsd: 0.003 }).aiCostUsd).toBe(0.003);
  });
  it("refuse un coût IA négatif", () => {
    expect(originalityQuoteSchema.safeParse({ ...base, aiCostUsd: -1 }).success).toBe(false);
  });
});

describe("corps du lancement de l'analyse", () => {
  it("withParaphrase est facultatif et booléen", () => {
    expect(runOriginalityRequestSchema.parse({ maxCostUsd: 0.01 })).toEqual({ maxCostUsd: 0.01 });
    expect(runOriginalityRequestSchema.parse({ maxCostUsd: 0.01, withParaphrase: true })).toEqual({ maxCostUsd: 0.01, withParaphrase: true });
    expect(runOriginalityRequestSchema.safeParse({ maxCostUsd: 0.01, withParaphrase: "oui" }).success).toBe(false);
  });
  it("garde les bornes du plafond", () => {
    expect(runOriginalityRequestSchema.safeParse({ maxCostUsd: -1 }).success).toBe(false);
    expect(runOriginalityRequestSchema.safeParse({ maxCostUsd: 11 }).success).toBe(false);
  });
});

describe("réécriture anti-reprise : corps et réponses", () => {
  const PROPOSAL = { passageIndex: 0, start: 0, end: 40, original: "texte repris", rewritten: "texte reformulé", stillCopied: false, note: null };

  it("le corps du devis exige un relevé et des numéros de passage entiers positifs (le nombre est contrôlé par le service)", () => {
    expect(rewriteQuoteRequestSchema.parse({ runId: "r1", passageIndexes: [0, 2] })).toEqual({ runId: "r1", passageIndexes: [0, 2] });
    expect(rewriteQuoteRequestSchema.safeParse({ passageIndexes: [0] }).success).toBe(false);
    expect(rewriteQuoteRequestSchema.safeParse({ runId: "", passageIndexes: [0] }).success).toBe(false);
    expect(rewriteQuoteRequestSchema.safeParse({ runId: "r1", passageIndexes: [-1] }).success).toBe(false);
    expect(rewriteQuoteRequestSchema.safeParse({ runId: "r1", passageIndexes: [1.5] }).success).toBe(false);
    expect(rewriteQuoteRequestSchema.safeParse({ runId: "r1" }).success).toBe(false);
    // Plus de REWRITE_MAX_PASSAGES : forme valide, refusé plus tard par le service (400 après run_stale).
    expect(rewriteQuoteRequestSchema.safeParse({ runId: "r1", passageIndexes: Array.from({ length: 11 }, (_, i) => i) }).success).toBe(true);
  });

  it("le corps de la réécriture ajoute le plafond de coût", () => {
    expect(rewriteRequestSchema.parse({ runId: "r1", passageIndexes: [0], maxCostUsd: 0.02 }).maxCostUsd).toBe(0.02);
    expect(rewriteRequestSchema.safeParse({ runId: "r1", passageIndexes: [0] }).success).toBe(false);
    expect(rewriteRequestSchema.safeParse({ runId: "r1", passageIndexes: [0], maxCostUsd: -1 }).success).toBe(false);
  });

  it("valide les propositions, le devis et le résultat", () => {
    expect(rewriteProposalSchema.parse(PROPOSAL)).toEqual(PROPOSAL);
    expect(rewriteProposalSchema.safeParse({ ...PROPOSAL, note: undefined }).success).toBe(false);
    expect(rewriteQuoteViewSchema.parse({ passages: 3, estimatedCostUsd: 0.01 })).toEqual({ passages: 3, estimatedCostUsd: 0.01 });
    expect(rewriteResultSchema.parse({ proposals: [PROPOSAL], costUsd: 0.002 }).proposals).toHaveLength(1);
    expect(rewriteResultSchema.safeParse({ proposals: [], costUsd: -1 }).success).toBe(false);
  });
});
