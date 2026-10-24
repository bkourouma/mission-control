import { describe, expect, it } from "vitest";
import { MODEL_PRICES, estimateMaxCostUsd } from "@/lib/seo/ai/pricing";
import { buildJudgeSystem, buildJudgeUser, PARAPHRASE_JUDGE_MAX_OUTPUT_TOKENS } from "./judge";
import { PARAPHRASE_JUDGE_MAX_CALLS, estimateParaphraseMaxCostUsd } from "./quote";
import { MAX_SENTENCE_CHARS, PARAPHRASE_BATCH_SIZE, type CandidatePair } from "./types";

const CHEAP = "deepseek/deepseek-v4.1-flash-1017";
const PRO = "deepseek/deepseek-v4-pro-0813";

describe("estimateParaphraseMaxCostUsd", () => {
  it("vaut 2 appels au maximum", () => {
    expect(PARAPHRASE_JUDGE_MAX_CALLS).toBe(2);
  });

  it("est strictement positif et arrondi à 4 décimales", () => {
    for (const model of Object.keys(MODEL_PRICES)) {
      const v = estimateParaphraseMaxCostUsd(model);
      expect(v).toBeGreaterThan(0);
      expect(Math.abs(Math.round(v * 1e4) / 1e4 - v)).toBeLessThan(1e-12);
    }
  });

  it("est plus élevé pour le modèle le plus cher", () => {
    expect(estimateParaphraseMaxCostUsd(PRO)).toBeGreaterThan(estimateParaphraseMaxCostUsd(CHEAP));
  });

  it("couvre un modèle inconnu (tarif le plus haut)", () => {
    expect(estimateParaphraseMaxCostUsd("modele/inconnu")).toBeGreaterThanOrEqual(estimateParaphraseMaxCostUsd(CHEAP));
  });

  it("est au moins le coût de 2 appels de taille maximale", () => {
    const worst: CandidatePair[] = Array.from({ length: PARAPHRASE_BATCH_SIZE }, (_, i) => ({
      id: i + 1,
      start: 0,
      end: 1,
      text: "a".repeat(MAX_SENTENCE_CHARS),
      wordCount: 60,
      sourceId: "s1",
      sourceText: "b".repeat(MAX_SENTENCE_CHARS),
      similarity: 1,
    }));
    const inputChars = buildJudgeSystem().reduce((n, b) => n + b.text.length, 0) + buildJudgeUser(worst).length;
    for (const model of [CHEAP, PRO]) {
      const real = 2 * estimateMaxCostUsd(model, { inputChars, maxOutputTokens: PARAPHRASE_JUDGE_MAX_OUTPUT_TOKENS });
      expect(estimateParaphraseMaxCostUsd(model)).toBeGreaterThanOrEqual(real);
    }
  });
});
