import { describe, expect, it } from "vitest";
import { DEFAULT_AI_MODEL } from "./types";
import {
  getReasoningCapabilities,
  MODEL_REASONING,
  REASONING_EFFORT_LEVELS,
  resolveReasoning,
  sameReasoning,
  type ModelReasoningCapabilities,
} from "./reasoning";

const DEFAULT = "deepseek/deepseek-v4.1-flash-1017";
const MANDATORY = "google/gemini-3.5-flash-lite";
const UNKNOWN = "editeur/modele-inconnu";

describe("table des capacités", () => {
  it("couvre le modèle par défaut, avec les valeurs relevées sur la liste publique", () => {
    expect(DEFAULT_AI_MODEL).toBe(DEFAULT);
    expect(MODEL_REASONING[DEFAULT]).toEqual({ mandatory: false, supportedEfforts: ["max", "high", "low", "none"] });
    expect(MODEL_REASONING[MANDATORY]).toEqual({ mandatory: true, supportedEfforts: ["high", "medium", "low", "minimal"] });
  });

  it("chaque effort de la table est un niveau connu d'OpenRouter", () => {
    for (const caps of Object.values(MODEL_REASONING)) {
      for (const level of caps.supportedEfforts ?? []) expect(REASONING_EFFORT_LEVELS).toContain(level);
    }
  });

  it("ignore un suffixe de variante (:online…) ; modèle inconnu : nul", () => {
    expect(getReasoningCapabilities(`${MANDATORY}:online`)).toBe(MODEL_REASONING[MANDATORY]);
    expect(getReasoningCapabilities(` ${DEFAULT} `)).toBe(MODEL_REASONING[DEFAULT]);
    expect(getReasoningCapabilities(UNKNOWN)).toBeNull();
    expect(getReasoningCapabilities("__proto__")).toBeNull();
  });
});

describe("resolveReasoning : modèle par défaut (raisonnement facultatif, efforts max/high/low/none)", () => {
  it("effort hors liste ramené au niveau accepté le plus proche, vers le bas", () => {
    expect(resolveReasoning(DEFAULT, "medium").param).toEqual({ effort: "low", exclude: true });
    expect(resolveReasoning(DEFAULT, undefined).param).toEqual({ effort: "low", exclude: true });
    expect(resolveReasoning(DEFAULT, "low").param).toEqual({ effort: "low", exclude: true });
    expect(resolveReasoning(DEFAULT, "high").param).toEqual({ effort: "high", exclude: true });
  });

  it("coupé : « none », la valeur que le modèle déclare ; au plus bas : « low »", () => {
    expect(resolveReasoning(DEFAULT, "off")).toEqual({ param: { effort: "none", exclude: true }, active: false, effort: "none" });
    expect(resolveReasoning(DEFAULT, "lowest")).toEqual({ param: { effort: "low", exclude: true }, active: true, effort: "low" });
  });

  it("jamais de budget en jetons", () => {
    for (const req of ["off", "lowest", "low", "medium", "high"] as const) {
      expect(JSON.stringify(resolveReasoning(DEFAULT, req).param)).not.toContain("max_tokens");
    }
  });
});

describe("resolveReasoning : raisonnement obligatoire", () => {
  it("jamais « none » ni enabled:false : l'effort le plus bas à la place", () => {
    const off = resolveReasoning(MANDATORY, "off");
    expect(off).toEqual({ param: { effort: "minimal", exclude: true }, active: true, effort: "minimal" });
    expect(JSON.stringify(off.param)).not.toContain("none");
    expect(JSON.stringify(off.param)).not.toContain("enabled");
    expect(resolveReasoning(MANDATORY, "lowest").param).toEqual({ effort: "minimal", exclude: true });
    expect(sameReasoning(off, resolveReasoning(MANDATORY, "lowest"))).toBe(true);
  });

  it("effort de la liste : envoyé tel quel ; variante :online : mêmes règles", () => {
    expect(resolveReasoning(MANDATORY, "low").param).toEqual({ effort: "low", exclude: true });
    expect(resolveReasoning(MANDATORY, "medium").param).toEqual({ effort: "medium", exclude: true });
    expect(resolveReasoning(`${MANDATORY}:online`, "low").param).toEqual({ effort: "low", exclude: true });
  });
});

describe("resolveReasoning : liste sans niveau bas (xhigh, high, none)", () => {
  const PRO = "deepseek/deepseek-v4-pro";

  it("la table contient les modèles relevés le 5 décembre 2026", () => {
    expect(MODEL_REASONING[PRO]).toEqual({ mandatory: false, supportedEfforts: ["xhigh", "high", "none"] });
    expect(getReasoningCapabilities("deepseek/deepseek-v4-pro-0813")).toEqual({ mandatory: false, supportedEfforts: ["max", "high", "low", "none"] });
    expect(getReasoningCapabilities("google/gemini-3.5-flash")?.mandatory).toBe(true);
    expect(getReasoningCapabilities("perplexity/sonar")).toBeNull();
  });

  it("« off » et un effort « low » ou « medium » donnent none ; « lowest » donne high ; « high » reste high", () => {
    expect(resolveReasoning(PRO, "off")).toEqual({ param: { effort: "none", exclude: true }, active: false, effort: "none" });
    for (const req of ["low", "medium", undefined] as const) {
      expect(resolveReasoning(PRO, req)).toEqual({ param: { effort: "none", exclude: true }, active: false, effort: "none" });
    }
    expect(resolveReasoning(PRO, "lowest")).toEqual({ param: { effort: "high", exclude: true }, active: true, effort: "high" });
    expect(resolveReasoning(PRO, "high").param).toEqual({ effort: "high", exclude: true });
    expect(resolveReasoning("deepseek/deepseek-v4-flash", "low").param).toEqual({ effort: "none", exclude: true });
  });

  it("raisonnement obligatoire sans niveau en dessous : le plus bas niveau actif, jamais none", () => {
    // Ligne de test ajoutée le temps du cas (aucun modèle obligatoire réel n'a cette liste), puis retirée.
    const table = MODEL_REASONING as Record<string, ModelReasoningCapabilities>;
    table["test/obligatoire-haut"] = { mandatory: true, supportedEfforts: ["xhigh", "high", "none"] };
    try {
      for (const req of ["off", "lowest", "low", "medium"] as const) {
        expect(resolveReasoning("test/obligatoire-haut", req).param).toEqual({ effort: "high", exclude: true });
      }
    } finally {
      delete table["test/obligatoire-haut"];
    }
    for (const req of ["off", "lowest", "low", "medium", "high"] as const) {
      expect(JSON.stringify(resolveReasoning(MANDATORY, req).param)).not.toContain("none");
    }
  });
});

describe("resolveReasoning : modèles Anthropic du chat", () => {
  const SONNET = "anthropic/claude-sonnet-5.5";
  const HAIKU = "anthropic/claude-haiku-5.5";

  it("Sonnet (raisonnement obligatoire) : « lowest » et « off » donnent low, jamais none", () => {
    expect(resolveReasoning(SONNET, "lowest")).toEqual({ param: { effort: "low", exclude: true }, active: true, effort: "low" });
    expect(resolveReasoning(SONNET, "off").param).toEqual({ effort: "low", exclude: true });
    expect(resolveReasoning(SONNET, "high").param).toEqual({ effort: "high", exclude: true });
  });

  it("Haiku (raisonnement facultatif) : « lowest » reste actif à low, « off » donne none", () => {
    expect(resolveReasoning(HAIKU, "lowest").param).toEqual({ effort: "low", exclude: true });
    expect(resolveReasoning(HAIKU, "off").param).toEqual({ effort: "none", exclude: true });
  });
});

describe("resolveReasoning : modèle inconnu (comportement sûr)", () => {
  it("effort demandé envoyé comme avant (« medium » à défaut)", () => {
    expect(resolveReasoning(UNKNOWN, undefined).param).toEqual({ effort: "medium", exclude: true });
    expect(resolveReasoning(UNKNOWN, "high").param).toEqual({ effort: "high", exclude: true });
  });

  it("coupé ou au plus bas : « low », jamais une coupure qu'il pourrait refuser", () => {
    expect(resolveReasoning(UNKNOWN, "off")).toEqual({ param: { effort: "low", exclude: true }, active: true, effort: "low" });
    expect(resolveReasoning(UNKNOWN, "lowest").param).toEqual({ effort: "low", exclude: true });
  });
});

describe("sameReasoning", () => {
  it("compare le paramètre envoyé", () => {
    expect(sameReasoning(resolveReasoning(DEFAULT, "off"), resolveReasoning(DEFAULT, "lowest"))).toBe(false);
    expect(sameReasoning(resolveReasoning(DEFAULT, "medium"), resolveReasoning(DEFAULT, "lowest"))).toBe(true);
  });
});
