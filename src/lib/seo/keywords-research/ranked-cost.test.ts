import { describe, expect, it } from "vitest";
import { estimateLabsCost } from "@/lib/dataforseo/config";
import { RANKED_COUNT_ENDPOINT, RANKED_COUNT_MAX_PAGES, estimateRankedCountCost } from "./ranked-cost";

describe("estimateRankedCountCost", () => {
  it("compte une requête Labs d'un résultat par page", () => {
    const e = estimateRankedCountCost(3);
    expect(e.usd).toBeCloseTo(3 * estimateLabsCost(1), 6);
    expect(e.calls).toEqual([{ id: "ranked_keywords", count: 3, usd: e.usd }]);
  });

  it("plafonne à 10 pages", () => {
    expect(estimateRankedCountCost(50)).toEqual(estimateRankedCountCost(RANKED_COUNT_MAX_PAGES));
    expect(estimateRankedCountCost(50).calls[0]?.count).toBe(10);
  });

  it("ne coûte rien sans page ou avec une valeur invalide", () => {
    for (const n of [0, -2, Number.NaN]) expect(estimateRankedCountCost(n)).toEqual({ usd: 0, calls: [] });
  });

  it("expose le chemin de l'appel", () => {
    expect(RANKED_COUNT_ENDPOINT).toBe("/dataforseo_labs/google/ranked_keywords/live");
  });
});
