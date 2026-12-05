import { describe, expect, it } from "vitest";
import { buildQuote, checkQuote, describeUnknownModels, formatQuoteUsd } from "./quote";

const MODELS = ["perplexity/sonar", "openai/gpt-4o-mini-search-preview", "google/gemini-3.5-flash-lite:online"];

describe("buildQuote", () => {
  it("calcule appels et total arrondi par excès", () => {
    const q = buildQuote({ prompts: 10, models: MODELS, remainingUsd: 5 });
    expect(q.calls).toBe(30);
    expect(q.perCallUsd).toEqual({ "perplexity/sonar": 0.015, "openai/gpt-4o-mini-search-preview": 0.04, "google/gemini-3.5-flash-lite:online": 0.03 });
    expect(q.totalUsd).toBe(0.85); // 0.085 x 10
    expect(q.remainingUsd).toBe(5);
  });
  it("arrondit au centime supérieur et au minimum 0,01", () => {
    expect(buildQuote({ prompts: 1, models: ["perplexity/sonar"], remainingUsd: null }).totalUsd).toBe(0.02);
    expect(buildQuote({ prompts: 1, models: ["perplexity/sonar", "x/y"], remainingUsd: null }).totalUsd).toBe(0.52);
  });
  it("renvoie 0 sans appel et ignore les nombres d'invites invalides", () => {
    expect(buildQuote({ prompts: 0, models: MODELS, remainingUsd: null }).totalUsd).toBe(0);
    expect(buildQuote({ prompts: 5, models: [], remainingUsd: null })).toMatchObject({ calls: 0, totalUsd: 0 });
    expect(buildQuote({ prompts: NaN, models: MODELS, remainingUsd: null }).prompts).toBe(0);
    expect(buildQuote({ prompts: -4, models: MODELS, remainingUsd: null }).calls).toBe(0);
  });
});

describe("checkQuote", () => {
  const ok = buildQuote({ prompts: 2, models: ["perplexity/sonar"], remainingUsd: 1 });
  it("retourne null quand tout va bien", () => {
    expect(checkQuote({ quote: ok, configured: true })).toBeNull();
    expect(checkQuote({ quote: ok, configured: true, maxCostUsd: ok.totalUsd })).toBeNull();
    expect(checkQuote({ quote: { ...ok, remainingUsd: null }, configured: true })).toBeNull();
  });
  it("respecte l'ordre des obstacles", () => {
    const none = buildQuote({ prompts: 0, models: [], remainingUsd: 0 });
    expect(checkQuote({ quote: none, configured: false })?.code).toBe("no_prompts");
    const noModel = buildQuote({ prompts: 3, models: [], remainingUsd: 0 });
    expect(checkQuote({ quote: noModel, configured: false })?.code).toBe("no_models");
    expect(checkQuote({ quote: { ...ok, remainingUsd: 0 }, configured: false })?.code).toBe("not_configured");
    expect(checkQuote({ quote: { ...ok, remainingUsd: 0 }, configured: true, maxCostUsd: 0 })?.code).toBe("cap_reached");
  });
  it("décrit le plafond avec les montants", () => {
    const b = checkQuote({ quote: { ...ok, remainingUsd: 0.01 }, configured: true });
    expect(b?.message).toContain("0,03 $");
    expect(b?.message).toContain("0,01 $");
    expect(b?.message).toContain("Paramètres › IA");
    expect(checkQuote({ quote: { ...ok, remainingUsd: ok.totalUsd }, configured: true })).toBeNull();
  });
  it("signale un devis qui a augmenté, y compris montant confirmé illisible", () => {
    expect(checkQuote({ quote: ok, configured: true, maxCostUsd: 0.01 })?.code).toBe("cost_changed");
    expect(checkQuote({ quote: ok, configured: true, maxCostUsd: NaN })?.code).toBe("cost_changed");
    expect(checkQuote({ quote: ok, configured: true, maxCostUsd: 99 })).toBeNull();
  });
});

describe("formatQuoteUsd", () => {
  it("formate en français", () => {
    expect(formatQuoteUsd(0.12)).toBe("0,12 $");
    expect(formatQuoteUsd(0)).toBe("0,00 $");
    expect(formatQuoteUsd(1.005)).toMatch(/^1,0[01] \$$/);
    expect(formatQuoteUsd(NaN)).toBe("0,00 $");
  });
});

describe("modèles au coût inconnu", () => {
  it("renseigne unknownModels (dédoublonné, dans l'ordre) et estime haut", () => {
    const q = buildQuote({ prompts: 1, models: ["perplexity/sonar", "x/cher:online", "y/autre", "x/cher:online"], remainingUsd: null });
    expect(q.unknownModels).toEqual(["x/cher:online", "y/autre"]);
    expect(q.perCallUsd["x/cher:online"]).toBe(0.5);
    expect(q.totalUsd).toBe(1.52); // 0.015 + 3 x 0.5 = 1.515, arrondi par excès
  });

  it("n'en signale aucun pour les modèles connus", () => {
    const q = buildQuote({ prompts: 2, models: MODELS, remainingUsd: 5 });
    expect(q.unknownModels).toEqual([]);
    expect(describeUnknownModels(q)).toBeNull();
  });

  it("décrit les modèles inconnus en français", () => {
    const q = buildQuote({ prompts: 1, models: ["acme/gros-modele"], remainingUsd: null });
    expect(describeUnknownModels(q)).toBe(
      "Le coût de gros-modele n'est pas répertorié : l'estimation est volontairement haute (0,50 $ par réponse) ; le coût réel sera celui facturé par OpenRouter.",
    );
  });
});
