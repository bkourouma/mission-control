import { describe, expect, it } from "vitest";
import { estimateCallCostUsd, isKnownCostModel, UNKNOWN_MODEL_COST_USD, getVisibilityModels, modelLabel, parseVisibilityModels } from "./models";
import { DEFAULT_VISIBILITY_MODELS, MAX_VISIBILITY_MODELS } from "./types";

describe("parseVisibilityModels", () => {
  it("retourne les modèles par défaut si vide, absent ou sans identifiant valide", () => {
    for (const raw of [undefined, null, "", " , ,"]) {
      expect(parseVisibilityModels(raw)).toEqual({ models: [...DEFAULT_VISIBILITY_MODELS], invalid: [] });
    }
    const r = parseVisibilityModels("pas un modele, UPPER/x");
    expect(r.models).toEqual([...DEFAULT_VISIBILITY_MODELS]);
    expect(r.invalid).toEqual(["pas un modele", "UPPER/x"]);
  });

  it("ignore les espaces, retire les doublons et garde l'ordre", () => {
    expect(parseVisibilityModels(" perplexity/sonar , openai/gpt-4o ,perplexity/sonar").models).toEqual([
      "perplexity/sonar",
      "openai/gpt-4o",
    ]);
  });

  it("accepte les suffixes :online et rejette les formes dangereuses", () => {
    const r = parseVisibilityModels("google/gemini-2.5-flash:online,../etc/passwd,a/b c,a/;rm,/x,x/");
    expect(r.models).toEqual(["google/gemini-2.5-flash:online"]);
    expect(r.invalid).toHaveLength(5);
  });

  it("tronque les identifiants énormes dans invalid et rejette > 80 caractères", () => {
    const huge = `a/${"b".repeat(500)}`;
    const r = parseVisibilityModels(huge);
    expect(r.invalid[0]!.length).toBeLessThanOrEqual(41);
    expect(r.models).toEqual([...DEFAULT_VISIBILITY_MODELS]);
    expect(parseVisibilityModels(`a/${"b".repeat(78)}`).models).toHaveLength(1);
    expect(parseVisibilityModels(`a/${"b".repeat(79)}`).invalid).toHaveLength(1);
  });

  it("plafonne au nombre maximal de modèles", () => {
    const raw = Array.from({ length: 10 }, (_, i) => `v/m${i}`).join(",");
    const r = parseVisibilityModels(raw);
    expect(r.models).toHaveLength(MAX_VISIBILITY_MODELS);
    expect(r.invalid).toHaveLength(10 - MAX_VISIBILITY_MODELS);
  });
});

describe("getVisibilityModels", () => {
  it("lit la variable d'environnement fournie", () => {
    expect(getVisibilityModels({ SEO_AI_VISIBILITY_MODELS: "a/b" })).toEqual(["a/b"]);
    expect(getVisibilityModels({})).toEqual([...DEFAULT_VISIBILITY_MODELS]);
  });
});

describe("modelLabel", () => {
  it("donne les libellés des modèles par défaut", () => {
    expect(DEFAULT_VISIBILITY_MODELS.map(modelLabel)).toEqual(["Perplexity Sonar", "GPT-4o mini Search", "Gemini 2.5 Flash (web)"]);
  });
  it("déduit un libellé pour les autres modèles", () => {
    expect(modelLabel("openai/gpt-4o")).toBe("gpt-4o");
    expect(modelLabel("meta/llama-3:nitro")).toBe("llama-3");
    expect(modelLabel("meta/llama-3:online")).toBe("llama-3 (web)");
    expect(modelLabel("sansslash")).toBe("sansslash");
    expect(modelLabel("constructor")).toBe("constructor");
  });
});

describe("estimateCallCostUsd", () => {
  it("applique la table puis le tarif prudent", () => {
    expect(estimateCallCostUsd("perplexity/sonar")).toBe(0.015);
    expect(estimateCallCostUsd("openai/gpt-4o-mini-search-preview")).toBe(0.04);
    expect(estimateCallCostUsd("google/gemini-2.5-flash:online")).toBe(0.03);
    expect(estimateCallCostUsd("x/inconnu")).toBe(0.5);
    expect(estimateCallCostUsd("")).toBe(0.5);
    expect(estimateCallCostUsd("openai/o3-pro:online")).toBe(UNKNOWN_MODEL_COST_USD);
    expect(UNKNOWN_MODEL_COST_USD).toBe(0.5);
    expect(isKnownCostModel("perplexity/sonar")).toBe(true);
    expect(isKnownCostModel("x/y:online")).toBe(false);
    expect(isKnownCostModel("toString")).toBe(false);
  });
});
