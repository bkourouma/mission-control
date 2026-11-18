import { describe, expect, it } from "vitest";
import type { OverviewRow } from "@/lib/seo/rank-metrics-types";
import { activeRules, applyRankFilters, describeRule, isRuleEmpty, newRule, type RankFilterRule, type RankFilterSet } from "./rank-filters";

function row(over: Partial<OverviewRow> & { keywordId: string }): OverviewRow {
  return {
    query: over.keywordId,
    tags: [],
    position: 5,
    checked: true,
    previousPosition: null,
    places: null,
    kind: null,
    competitorPositions: {},
    volume: 100,
    difficulty: 30,
    intent: "informational",
    cpc: 1,
    features: [],
    ownFeatures: [],
    url: null,
    targetPage: null,
    estimatedTraffic: null,
    week: "2026-10-12",
    ...over,
  };
}

const ROWS: OverviewRow[] = [
  row({ keywordId: "a", position: 2, volume: 1000, difficulty: 20, cpc: 0.5, intent: "commercial", kind: "up", places: 3, tags: ["marque"], features: ["images"], ownFeatures: ["images"] }),
  row({ keywordId: "b", position: 15, volume: 50, difficulty: 60, cpc: 2.5, intent: "transactional", kind: "down", places: -4, tags: ["blog", "guide"], features: ["featured_snippet", "images"] }),
  row({ keywordId: "c", position: null, volume: null, difficulty: null, cpc: null, intent: null, kind: "left", places: null, tags: [] }),
  row({ keywordId: "d", position: null, checked: false, volume: 300, difficulty: 10, cpc: 1, intent: "informational", kind: null, places: null, tags: ["blog"] }),
  row({ keywordId: "e", position: 8, kind: "new", places: null, volume: 100, features: ["local_pack"] }),
];

const ids = (rows: OverviewRow[]) => rows.map((r) => r.keywordId);
const set = (combinator: "and" | "or", ...rules: RankFilterRule[]): RankFilterSet => ({ combinator, rules });
const clean = (s: string) => s.replace(/[  ]/g, " ");

describe("applyRankFilters : bases", () => {
  it("sans règle, garde tout dans l'ordre", () => {
    expect(ids(applyRankFilters(ROWS, set("and")))).toEqual(["a", "b", "c", "d", "e"]);
    expect(ids(applyRankFilters(ROWS, set("or")))).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("ignore les règles vides", () => {
    const empty = newRule("volume", "r1");
    expect(isRuleEmpty(empty)).toBe(true);
    expect(ids(applyRankFilters(ROWS, set("and", empty, newRule("tags", "r2"))))).toEqual(["a", "b", "c", "d", "e"]);
    expect(activeRules(set("and", empty))).toEqual([]);
  });

  it("ne modifie pas le tableau d'origine", () => {
    const copy = [...ROWS];
    applyRankFilters(ROWS, set("and", { id: "x", type: "volume", min: 500, max: null }));
    expect(ROWS).toEqual(copy);
  });
});

describe("applyRankFilters : ET / OU", () => {
  const vol: RankFilterRule = { id: "1", type: "volume", min: 100, max: null };
  const diff: RankFilterRule = { id: "2", type: "difficulty", min: null, max: 25 };

  it("ET : toutes les conditions", () => {
    expect(ids(applyRankFilters(ROWS, set("and", vol, diff)))).toEqual(["a", "d"]);
  });
  it("OU : au moins une condition", () => {
    expect(ids(applyRankFilters(ROWS, set("or", vol, diff)))).toEqual(["a", "d", "e"]);
  });
  it("une règle vide n'annule pas un ET", () => {
    expect(ids(applyRankFilters(ROWS, set("and", vol, newRule("cpc", "3"))))).toEqual(["a", "d", "e"]);
  });
});

describe("applyRankFilters : chaque règle", () => {
  it("volume : bornes incluses, null exclu", () => {
    expect(ids(applyRankFilters(ROWS, set("and", { id: "1", type: "volume", min: 100, max: 300 })))).toEqual(["d", "e"]);
    expect(ids(applyRankFilters(ROWS, set("and", { id: "1", type: "volume", min: null, max: 60 })))).toEqual(["b"]);
  });

  it("bornes inversées : échangées", () => {
    expect(ids(applyRankFilters(ROWS, set("and", { id: "1", type: "volume", min: 300, max: 100 })))).toEqual(["d", "e"]);
  });

  it("position : plage, non classé, pas relevé", () => {
    const r = (o: Partial<Extract<RankFilterRule, { type: "position" }>>): RankFilterRule => ({ id: "p", type: "position", min: null, max: null, unranked: false, unchecked: false, ...o });
    expect(ids(applyRankFilters(ROWS, set("and", r({ min: 1, max: 10 }))))).toEqual(["a", "e"]);
    expect(ids(applyRankFilters(ROWS, set("and", r({ unranked: true }))))).toEqual(["c"]);
    expect(ids(applyRankFilters(ROWS, set("and", r({ unchecked: true }))))).toEqual(["d"]);
    expect(ids(applyRankFilters(ROWS, set("and", r({ unranked: true, unchecked: true }))))).toEqual(["c", "d"]);
    expect(ids(applyRankFilters(ROWS, set("and", r({ max: 10, unranked: true }))))).toEqual(["a", "c", "e"]);
  });

  it("variation : mouvements et plage de places", () => {
    const v = (o: Partial<Extract<RankFilterRule, { type: "variation" }>>): RankFilterRule => ({ id: "v", type: "variation", kinds: [], minPlaces: null, maxPlaces: null, ...o });
    expect(ids(applyRankFilters(ROWS, set("and", v({ kinds: ["up"] }))))).toEqual(["a"]);
    expect(ids(applyRankFilters(ROWS, set("and", v({ kinds: ["down", "left"] }))))).toEqual(["b", "c"]);
    expect(ids(applyRankFilters(ROWS, set("and", v({ kinds: ["new"] }))))).toEqual(["e"]);
    expect(ids(applyRankFilters(ROWS, set("and", v({ minPlaces: 2 }))))).toEqual(["a"]);
    expect(ids(applyRankFilters(ROWS, set("and", v({ maxPlaces: -1 }))))).toEqual(["b"]);
  });

  it("intention : une ou plusieurs, null exclu", () => {
    expect(ids(applyRankFilters(ROWS, set("and", { id: "i", type: "intent", intents: ["commercial", "transactional"] })))).toEqual(["a", "b"]);
  });

  it("difficulté et CPC", () => {
    expect(ids(applyRankFilters(ROWS, set("and", { id: "d", type: "difficulty", min: 50, max: null })))).toEqual(["b"]);
    expect(ids(applyRankFilters(ROWS, set("and", { id: "c", type: "cpc", min: 1, max: 2 })))).toEqual(["d", "e"]);
  });

  it("élément SERP : présent, occupé, absent", () => {
    const s = (state: "present" | "owned" | "absent"): RankFilterRule => ({ id: "s", type: "serp", feature: "images", state });
    expect(ids(applyRankFilters(ROWS, set("and", s("present"))))).toEqual(["a", "b"]);
    expect(ids(applyRankFilters(ROWS, set("and", s("owned"))))).toEqual(["a"]);
    // « absent » exclut le mot-clé jamais relevé (d).
    expect(ids(applyRankFilters(ROWS, set("and", s("absent"))))).toEqual(["c", "e"]);
  });

  it("élément SERP sans élément choisi : règle vide", () => {
    expect(isRuleEmpty({ id: "s", type: "serp", feature: null, state: "present" })).toBe(true);
  });

  it("étiquettes : au moins une, insensible à la casse", () => {
    expect(ids(applyRankFilters(ROWS, set("and", { id: "t", type: "tags", tags: ["BLOG"] })))).toEqual(["b", "d"]);
    expect(ids(applyRankFilters(ROWS, set("and", { id: "t", type: "tags", tags: ["marque", "guide"] })))).toEqual(["a", "b"]);
  });
});

describe("describeRule", () => {
  it("décrit chaque type en français", () => {
    expect(clean(describeRule({ id: "1", type: "volume", min: 1000, max: null }))).toBe("Volume : au moins 1 000");
    expect(clean(describeRule({ id: "1", type: "volume", min: 10, max: 500 }))).toBe("Volume : de 10 à 500");
    expect(describeRule({ id: "1", type: "difficulty", min: null, max: 40 })).toBe("Difficulté : au plus 40");
    expect(clean(describeRule({ id: "1", type: "cpc", min: 1.5, max: null }))).toBe("CPC : au moins 1,50 $");
    expect(describeRule({ id: "1", type: "position", min: 1, max: 10, unranked: true, unchecked: false })).toBe("Position : de 1 à 10 ou Hors top 100");
    expect(describeRule({ id: "1", type: "position", min: null, max: null, unranked: false, unchecked: true })).toBe("Position : pas encore relevé");
    expect(describeRule({ id: "1", type: "variation", kinds: ["up", "entered"], minPlaces: null, maxPlaces: null })).toBe("Variation : monte ou entré dans le top 100");
    expect(clean(describeRule({ id: "1", type: "variation", kinds: [], minPlaces: 2, maxPlaces: 5 }))).toBe("Variation : de +2 à +5 places");
    expect(describeRule({ id: "1", type: "intent", intents: ["commercial", "transactional"] })).toBe("Intention : Commerciale ou Transactionnelle");
    expect(describeRule({ id: "1", type: "serp", feature: "featured_snippet", state: "owned" })).toBe("Extrait optimisé : occupé par votre site");
    expect(describeRule({ id: "1", type: "tags", tags: ["blog", "guide"] })).toBe("Étiquettes : blog ou guide");
  });

  it("signale une règle à renseigner", () => {
    expect(describeRule(newRule("volume", "x"))).toBe("Volume : (à renseigner)");
    expect(describeRule(newRule("serp", "x"))).toBe("Élément SERP : (à choisir)");
  });
});
