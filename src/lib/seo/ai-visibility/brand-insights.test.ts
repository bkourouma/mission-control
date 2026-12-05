import { describe, expect, it } from "vitest";
import { brandInsightsByModel, parseBrandRank, parseSentiment } from "./brand-insights";
import type { ScoreRow } from "./types";

const row = (p: Partial<ScoreRow> & { model: string }): ScoreRow => ({ promptId: "p", cited: true, kind: "text", sourceRank: null, competitors: [], ...p });

describe("brandInsightsByModel", () => {
  it("rang moyen (1 décimale) et répartition des tonalités, par modèle", () => {
    const rows = [
      row({ model: "a", brandRank: 1, sentiment: "positive" }),
      row({ model: "a", brandRank: 2, sentiment: "negative" }),
      row({ model: "a", brandRank: 2, sentiment: "neutral" }),
      row({ model: "a", cited: false, kind: "none" }),
      row({ model: "b", brandRank: 3, sentiment: "positive" }),
      row({ model: "b", failed: true, brandRank: 1, sentiment: "positive" }),
    ];
    expect(brandInsightsByModel(rows, ["a", "b", "c"])).toEqual([
      { model: "a", rankedAnswers: 3, averageRank: 1.7, sentiments: { positive: 1, neutral: 1, negative: 1 }, unrated: 1 },
      { model: "b", rankedAnswers: 1, averageRank: 3, sentiments: { positive: 1, neutral: 0, negative: 0 }, unrated: 0 },
      { model: "c", rankedAnswers: 0, averageRank: null, sentiments: { positive: 0, neutral: 0, negative: 0 }, unrated: 0 },
    ]);
  });

  it("anciennes lignes (valeurs absentes ou nulles) : aucun rang, tout « non évalué »", () => {
    const rows = [row({ model: "a" }), row({ model: "a", brandRank: null, sentiment: null })];
    expect(brandInsightsByModel(rows, ["a"])[0]).toMatchObject({ rankedAnswers: 0, averageRank: null, unrated: 2 });
  });

  it("valeurs invalides ignorées", () => {
    expect(parseSentiment("joyeux")).toBeNull();
    expect(parseSentiment("positive")).toBe("positive");
    expect(parseBrandRank(0)).toBeNull();
    expect(parseBrandRank(1.5)).toBeNull();
    expect(parseBrandRank("2")).toBeNull();
    expect(parseBrandRank(2)).toBe(2);
  });
});
