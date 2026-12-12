import { describe, expect, it } from "vitest";
import { callInputChars, computeCostUsd, estimateMaxCostUsd, getModelPrice, MODEL_PRICES } from "./pricing";

describe("getModelPrice", () => {
  it("renvoie le tarif d'un modèle connu", () => {
    expect(getModelPrice("deepseek/deepseek-v4.1-flash-1017")).toEqual({
      inputPerMillion: 0.3,
      outputPerMillion: 1.2,
      cacheReadPerMillion: 0.006,
      known: true,
    });
  });

  it("le modèle pro relit le cache au prix d'entrée", () => {
    const p = MODEL_PRICES["deepseek/deepseek-v4-pro-0813"];
    expect(p.cacheReadPerMillion).toBe(p.inputPerMillion);
  });

  it("retient le prix le plus élevé pour un modèle inconnu", () => {
    const p = getModelPrice("autre/modele");
    expect(p.known).toBe(false);
    expect(p.inputPerMillion).toBe(2);
    expect(p.outputPerMillion).toBe(10);
    expect(p.cacheReadPerMillion).toBe(1.32);
  });

  it("connaît les tarifs des modèles de la discussion avec le superviseur", () => {
    expect(getModelPrice("anthropic/claude-sonnet-5.5")).toEqual({
      inputPerMillion: 2,
      outputPerMillion: 10,
      cacheReadPerMillion: 0.1,
      known: true,
    });
    expect(getModelPrice("anthropic/claude-haiku-5.5")).toEqual({
      inputPerMillion: 0.1,
      outputPerMillion: 0.5,
      cacheReadPerMillion: 0.01,
      known: true,
    });
  });

  it("ne confond pas un nom hérité de Object avec un modèle", () => {
    expect(getModelPrice("constructor").known).toBe(false);
  });
});

describe("computeCostUsd", () => {
  it("applique entrée, cache et sortie", () => {
    // (1 000 000 - 400 000) * 0,30 + 400 000 * 0,006 + 500 000 * 1,20 = 0,18 + 0,0024 + 0,6
    expect(
      computeCostUsd("deepseek/deepseek-v4.1-flash-1017", { inputTokens: 1_000_000, cachedTokens: 400_000, outputTokens: 500_000 }),
    ).toBe(0.7824);
  });

  it("arrondit à 6 décimales (0,0000015 $ donne 0,000002 $)", () => {
    expect(computeCostUsd("deepseek/deepseek-v4.1-flash-1017", { inputTokens: 1, cachedTokens: 0, outputTokens: 1 })).toBe(0.000002);
  });

  it("borne les jetons de cache à l'entrée", () => {
    const a = computeCostUsd("deepseek/deepseek-v4.1-flash-1017", { inputTokens: 100, cachedTokens: 500, outputTokens: 0 });
    const b = computeCostUsd("deepseek/deepseek-v4.1-flash-1017", { inputTokens: 100, cachedTokens: 100, outputTokens: 0 });
    expect(a).toBe(b);
  });
});

describe("estimateMaxCostUsd", () => {
  it("compte les caractères / 2,5 au prix plein et la sortie au plafond", () => {
    // 2 500 000 caractères -> 1 000 000 jetons * 0,30 = 0,30 ; 1 000 000 jetons de sortie * 1,20 = 1,20
    expect(estimateMaxCostUsd("deepseek/deepseek-v4.1-flash-1017", { inputChars: 2_500_000, maxOutputTokens: 1_000_000 })).toBe(1.5);
  });
});

describe("callInputChars", () => {
  it("additionne les blocs system et le message (même taille que le contrôle du plafond)", () => {
    expect(callInputChars({ system: [{ text: "abc" }, { text: "de" }], user: "fgh" })).toBe(8);
    expect(callInputChars({ system: [], user: "" })).toBe(0);
  });
});
