import { describe, expect, it } from "vitest";
import { roundUsd } from "@/lib/dataforseo/config";
import { IDEAS_DEFAULT_LIMIT, estimateIdeasCost, estimateKeywordOverviewCost, estimateSerpTop10Cost, estimateStrategyCost } from "./cost";
import { STRATEGY_IDEAS_LIMIT, STRATEGY_IDEAS_PER_SEED, estimateStrategyRunCost, strategyPlanKeywords, type PlanIdea } from "./strategy-cost";

const ideas = (n: number, prefix: string, base = 1000): PlanIdea[] => Array.from({ length: n }, (_, i) => ({ keyword: `${prefix} ${i}`, volume: base - i }));

describe("constantes", () => {
  it("partagent la limite de l'écran Idées", () => {
    expect(STRATEGY_IDEAS_PER_SEED).toBe(15);
    expect(STRATEGY_IDEAS_LIMIT).toBe(IDEAS_DEFAULT_LIMIT);
  });
});

describe("strategyPlanKeywords", () => {
  it("graine + 15 meilleures idées par volume", () => {
    const list = strategyPlanKeywords(["assurance"], { assurance: [...ideas(40, "idée")].reverse() });
    expect(list).toHaveLength(16);
    expect(list[0]).toBe("assurance");
    expect(list[1]).toBe("idée 0");
    expect(list[15]).toBe("idée 14");
  });

  it("retire les doublons entre graines et plafonne à graines x 16", () => {
    const shared = [{ keyword: "commun", volume: 5000 }, ...ideas(30, "x")];
    const list = strategyPlanKeywords(["a", "b"], { a: shared, b: [...shared, ...ideas(30, "y", 500)] });
    expect(new Set(list).size).toBe(list.length);
    expect(list.filter((k) => k === "commun")).toHaveLength(1);
    expect(list.length).toBeLessThanOrEqual(2 * 16);
    expect(list).toHaveLength(32);
  });

  it("graine retrouvée parmi les idées, volumes inconnus en dernier, mots normalisés", () => {
    const list = strategyPlanKeywords(["Assurance  Auto"], {
      "assurance auto": [
        { keyword: "assurance auto", volume: 9000 },
        { keyword: "SANS VOLUME", volume: null },
        { keyword: "petit", volume: 1 },
      ],
    });
    expect(list).toEqual(["assurance auto", "petit", "sans volume"]);
  });

  it("sans idées : seulement les graines", () => {
    expect(strategyPlanKeywords(["a", "b"], {})).toEqual(["a", "b"]);
    expect(strategyPlanKeywords([], {})).toEqual([]);
  });
});

describe("estimateStrategyRunCost", () => {
  it("1 graine : idées + 16 relevés + 1 fiche", () => {
    const expected = roundUsd(estimateIdeasCost("broad", IDEAS_DEFAULT_LIMIT).usd + 16 * estimateSerpTop10Cost().usd + estimateKeywordOverviewCost(1).usd);
    const cost = estimateStrategyRunCost(1);
    expect(cost.usd).toBeCloseTo(expected, 6);
    expect(cost.parts).toHaveLength(3);
    expect(roundUsd(cost.parts.reduce((s, p) => s + p.usd, 0))).toBe(cost.usd);
  });

  it("5 graines : cinq fois plus ; plus cher que le devis des seuls relevés des graines", () => {
    const one = estimateStrategyRunCost(1).usd;
    expect(estimateStrategyRunCost(5).usd).toBeCloseTo(one * 5, 5);
    expect(estimateStrategyRunCost(1).usd).toBeGreaterThan(estimateStrategyCost(1).usd);
  });

  it("0 graine : rien ; 9 graines : ramené à 5 ; valeurs invalides : 0", () => {
    expect(estimateStrategyRunCost(0)).toEqual({ usd: 0, parts: [] });
    expect(estimateStrategyRunCost(9)).toEqual(estimateStrategyRunCost(5));
    expect(estimateStrategyRunCost(Number.NaN).usd).toBe(0);
    expect(estimateStrategyRunCost(-2).usd).toBe(0);
  });
});
