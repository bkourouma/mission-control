import { describe, expect, it } from "vitest";
import {
  IDEAS_CACHE_KIND,
  IDEAS_DEFAULT_LIMIT,
  IDEAS_MAX_LIMIT,
  IDEAS_MODE_CALL,
  LABS_CACHE_KINDS,
  LABS_CALLS,
  SERP_LIVE_COST_PER_PAGE_USD,
  SERP_TOP_RESULTS,
  STRATEGY_MAX_SEEDS,
  capReachedMessage,
  clampIdeasLimit,
  estimateBulkDifficultyCost,
  estimateIdeasCost,
  estimateKeywordCardCost,
  estimateKeywordOverviewCost,
  estimatePageMetricsCost,
  estimateSearchIntentCost,
  estimateSerpTop10Cost,
  estimateStrategyCost,
  fingerprint,
  keywordCacheTarget,
  wouldExceedCap,
} from "./cost";
import { MAX_SEEDS, normalizeKeyword, SERP_OVERVIEW_SIZE } from "./types";

describe("catalogue des appels", () => {
  it("chaque appel a un id unique et un point d'entrée qui commence par /", () => {
    const ids = LABS_CALLS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const call of LABS_CALLS) {
      expect(call.endpoint.startsWith("/")).toBe(true);
      expect(call.endpoint.startsWith("/v3")).toBe(false);
      expect(call.maxItemsPerRequest).toBeGreaterThan(0);
    }
  });

  it("aucun appel n'utilise la file prioritaire", () => {
    for (const call of LABS_CALLS) {
      expect(call.endpoint).not.toMatch(/priority/i);
      expect(call.pricing.formula).not.toMatch(/prioritaire/i);
    }
  });

  it("les familles et le tarif SERP en direct sont cohérents", () => {
    const serp = LABS_CALLS.filter((c) => c.family === "serp");
    expect(serp.map((c) => c.endpoint)).toEqual(["/serp/google/organic/live/advanced"]);
    expect(serp[0].pricing.perItemUsd).toBe(SERP_LIVE_COST_PER_PAGE_USD);
    expect(SERP_LIVE_COST_PER_PAGE_USD).toBe(0.002);
    expect(LABS_CALLS.find((c) => c.id === "keyword_overview")).toMatchObject({ confirmed: true, maxItemsPerRequest: 700 });
  });

  it("chaque mode d'idées pointe vers un appel du catalogue et possède un type de cache", () => {
    const ids = new Set<string>(LABS_CALLS.map((c) => c.id));
    for (const [mode, id] of Object.entries(IDEAS_MODE_CALL)) {
      expect(ids.has(id)).toBe(true);
      expect(IDEAS_CACHE_KIND[mode as keyof typeof IDEAS_CACHE_KIND]).toBe(`kw_ideas_${mode}`);
    }
    expect(IDEAS_MODE_CALL.questions).toBe("keyword_suggestions");
  });
});

describe("estimateurs", () => {
  it("fiche de mots-clés : 0,012 + 0,00012 par mot-clé, un lot par tranche de 700", () => {
    expect(estimateKeywordOverviewCost(1).usd).toBe(0.01212);
    expect(estimateKeywordOverviewCost(700).usd).toBe(0.096);
    // 701 mots-clés : deux requêtes (700 puis 1) = 0,096 + 0,01212
    const e = estimateKeywordOverviewCost(701);
    expect(e.usd).toBe(0.10812);
    expect(e.calls).toEqual([{ id: "keyword_overview", count: 2, usd: 0.10812 }]);
    expect(estimateKeywordOverviewCost(0)).toEqual({ usd: 0, calls: [] });
    expect(estimateKeywordOverviewCost(-3).usd).toBe(0);
    expect(estimateKeywordOverviewCost(Number.NaN).usd).toBe(0);
  });

  it("idées : une requête, 700 résultats par défaut, 1000 au maximum", () => {
    expect(IDEAS_DEFAULT_LIMIT).toBe(700);
    expect(IDEAS_MAX_LIMIT).toBe(1000);
    expect(estimateIdeasCost("broad").usd).toBe(0.096);
    expect(estimateIdeasCost("broad", 1000).usd).toBe(0.132);
    expect(estimateIdeasCost("broad", 5000).usd).toBe(0.132);
    expect(estimateIdeasCost("related", 100).usd).toBe(0.024);
    expect(estimateIdeasCost("questions", 100).calls).toEqual([{ id: "keyword_suggestions", count: 1, usd: 0.024 }]);
    expect(estimateIdeasCost("suggestions", 100).calls[0].id).toBe("keyword_suggestions");
    expect(estimateIdeasCost("exact", 100).calls[0].id).toBe("keyword_ideas");
  });

  it("limite d'idées bornée", () => {
    expect(clampIdeasLimit(undefined)).toBe(700);
    expect(clampIdeasLimit(Number.NaN)).toBe(700);
    expect(clampIdeasLimit(0)).toBe(1);
    expect(clampIdeasLimit(250.9)).toBe(250);
    expect(clampIdeasLimit(99_999)).toBe(1000);
  });

  it("10 premiers résultats en direct : 0,004 $ (page + page de vérification)", () => {
    expect(estimateSerpTop10Cost()).toEqual({ usd: 0.004, calls: [{ id: "serp_top10", count: 1, usd: 0.004 }] });
  });

  it("trafic des pages : 0,012 + 0,00012 par page", () => {
    expect(estimatePageMetricsCost(10).usd).toBe(0.0132);
    expect(estimatePageMetricsCost(1001).usd).toBe(0.14412);
    expect(estimatePageMetricsCost(0).usd).toBe(0);
  });

  it("difficulté et intention en lot", () => {
    expect(estimateBulkDifficultyCost(1000).usd).toBe(0.132);
    expect(estimateBulkDifficultyCost(50).usd).toBe(0.018);
    expect(estimateSearchIntentCost(1000).usd).toBe(0.132);
    expect(estimateSearchIntentCost(100).usd).toBe(0.024);
    expect(estimateSearchIntentCost(0).calls).toEqual([]);
  });

  it("fiche complète : fiche 0,01212 + top 10 0,004 + trafic 0,0132 = 0,02932", () => {
    const e = estimateKeywordCardCost();
    expect(e.usd).toBe(0.02932);
    expect(e.calls.map((c) => c.id)).toEqual(["keyword_overview", "serp_top10", "bulk_traffic_estimation"]);
    expect(e.calls.reduce((s, c) => s + c.usd, 0)).toBeCloseTo(e.usd, 9);
  });

  it("stratégie : par mot de départ 0,0172, plus la fiche de l'ensemble", () => {
    expect(STRATEGY_MAX_SEEDS).toBe(5);
    expect(STRATEGY_MAX_SEEDS).toBe(MAX_SEEDS);
    expect(SERP_TOP_RESULTS).toBe(SERP_OVERVIEW_SIZE);
    // 1 mot : 0,0172 + 0,01212
    expect(estimateStrategyCost(1).usd).toBe(0.02932);
    // 5 mots : 5 x 0,0172 = 0,086 ; fiche de 5 mots-clés = 0,0126 ; total 0,0886
    const five = estimateStrategyCost(5);
    expect(five.usd).toBe(0.0986);
    expect(five.calls).toEqual([
      { id: "serp_top10", count: 5, usd: 0.02 },
      { id: "bulk_traffic_estimation", count: 5, usd: 0.066 },
      { id: "keyword_overview", count: 1, usd: 0.0126 },
    ]);
    // au-delà de 5 : borné
    expect(estimateStrategyCost(12).usd).toBe(0.0986);
    expect(estimateStrategyCost(0)).toEqual({ usd: 0, calls: [] });
  });
});

describe("cache", () => {
  it("types de cache attendus", () => {
    expect(Object.values(LABS_CACHE_KINDS).sort()).toEqual(
      [
        "kw_difficulty",
        "kw_ideas_broad",
        "kw_ideas_exact",
        "kw_ideas_phrase",
        "kw_ideas_questions",
        "kw_ideas_related",
        "kw_ideas_suggestions",
        "kw_intent",
        "kw_overview",
        "kw_pages",
        "kw_serp",
      ].sort(),
    );
  });

  it("normalise le mot-clé", () => {
    expect(normalizeKeyword("  Chaussures   DE  Running ")).toBe("chaussures de running");
    expect(keywordCacheTarget("a|b")).toBe("a b");
    expect(keywordCacheTarget("café ")).toBe(keywordCacheTarget("café"));
    // forme composée et décomposée : même cible
    expect(normalizeKeyword("éte")).toBe(normalizeKeyword("éte"));
    expect(keywordCacheTarget("  Été ")).toBe("été");
  });

  it("empreinte déterministe (valeurs connues FNV-1a 32 bits)", () => {
    expect(fingerprint("")).toBe("811c9dc5");
    expect(fingerprint("a")).toBe("e40c292c");
    expect(fingerprint("foobar")).toBe("bf9cf968");
    expect(fingerprint("x")).toBe(fingerprint("x"));
  });

  it("sans paramètres, la cible est le mot-clé seul", () => {
    expect(keywordCacheTarget("Vélo")).toBe("vélo");
    expect(keywordCacheTarget("Vélo", {})).toBe("vélo");
    expect(keywordCacheTarget("Vélo", { limit: undefined })).toBe("vélo");
  });

  it("avec paramètres : mot-clé|empreinte, insensible à l'ordre des clés", () => {
    const a = keywordCacheTarget("vélo", { limit: 700, filters: { volumeMin: 10, kw: ["a", "b"] } });
    const b = keywordCacheTarget("VÉLO ", { filters: { kw: ["a", "b"], volumeMin: 10 }, limit: 700 });
    expect(a).toBe(b);
    expect(a).toMatch(/^vélo\|[0-9a-f]{8}$/);
  });

  it("paramètres distincts : cibles distinctes", () => {
    const base = keywordCacheTarget("vélo", { limit: 700 });
    expect(keywordCacheTarget("vélo", { limit: 1000 })).not.toBe(base);
    expect(keywordCacheTarget("vélo", { limit: 700, filters: { volumeMin: 10 } })).not.toBe(base);
    expect(keywordCacheTarget("vélo", { limit: 700, filters: { volumeMin: 20 } })).not.toBe(
      keywordCacheTarget("vélo", { limit: 700, filters: { volumeMin: 10 } }),
    );
    // l'ordre d'un tableau compte
    expect(keywordCacheTarget("vélo", { kw: ["a", "b"] })).not.toBe(keywordCacheTarget("vélo", { kw: ["b", "a"] }));
    expect(keywordCacheTarget("vélo", { limit: 700 })).not.toBe("vélo");
  });
});

describe("plafond", () => {
  it("dépasse seulement au-delà du plafond", () => {
    expect(wouldExceedCap({ spentUsd: 49.9, estimateUsd: 0.1, capUsd: 50 })).toBe(false);
    expect(wouldExceedCap({ spentUsd: 49.9, estimateUsd: 0.100001, capUsd: 50 })).toBe(true);
    expect(wouldExceedCap({ spentUsd: 0, estimateUsd: 0.132, capUsd: 50 })).toBe(false);
    expect(wouldExceedCap({ spentUsd: 50, estimateUsd: 0.002, capUsd: 50 })).toBe(true);
  });

  it("le message annonce coût, reste et plafond", () => {
    const msg = capReachedMessage({ spentUsd: 49.95, estimateUsd: 0.132, capUsd: 50 });
    expect(msg).toContain("0,13");
    expect(msg).toContain("0,05");
    expect(msg).toContain("50,00");
    expect(msg).toContain("plafond mensuel");
    expect(msg).toContain("n'a pas été lancée");
  });

  it("le reste ne devient jamais négatif", () => {
    const msg = capReachedMessage({ spentUsd: 60, estimateUsd: 1, capUsd: 50 });
    expect(msg).toContain("0,00");
    expect(msg).not.toContain("-");
  });
});
