import { describe, expect, it } from "vitest";
import { AI_COMPLETE_MAX_ATTEMPTS } from "@/lib/seo/ai/types";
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

  it("compte les lots ET les tentatives du client IA : exactement le calcul attendu", () => {
    expect(AI_COMPLETE_MAX_ATTEMPTS).toBe(2);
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
    const perCall = estimateMaxCostUsd(CHEAP, { inputChars, maxOutputTokens: PARAPHRASE_JUDGE_MAX_OUTPUT_TOKENS });
    const expected = perCall * PARAPHRASE_JUDGE_MAX_CALLS * AI_COMPLETE_MAX_ATTEMPTS;
    const got = estimateParaphraseMaxCostUsd(CHEAP);
    expect(got).toBeGreaterThanOrEqual(expected);
    // Au-dessus du calcul exact, le devis ne gagne que la marge du pire cas des phrases et l'arrondi par excès (4 décimales).
    expect(got).toBeLessThan(expected * 1.25);
    // Et il dépasse nettement ce que donnerait une seule tentative par lot.
    expect(got).toBeGreaterThan(perCall * PARAPHRASE_JUDGE_MAX_CALLS);
  });

  it("couvre un modèle inconnu (tarif le plus haut)", () => {
    expect(estimateParaphraseMaxCostUsd("modele/inconnu")).toBeGreaterThanOrEqual(estimateParaphraseMaxCostUsd(CHEAP));
  });

  it("est au moins le coût de 2 lots × 2 tentatives de taille maximale", () => {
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
      const real = PARAPHRASE_JUDGE_MAX_CALLS * AI_COMPLETE_MAX_ATTEMPTS * estimateMaxCostUsd(model, { inputChars, maxOutputTokens: PARAPHRASE_JUDGE_MAX_OUTPUT_TOKENS });
      expect(estimateParaphraseMaxCostUsd(model)).toBeGreaterThanOrEqual(real);
    }
  });
});
