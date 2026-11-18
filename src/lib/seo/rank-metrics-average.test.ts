import { describe, expect, it } from "vitest";
import { RANKED_AVERAGE_DEFINITION, rankedAverage, rankedBasisLabel } from "./rank-metrics-average";

describe("rankedAverage : définition unique de la position moyenne", () => {
  it("exclut les non classés (jamais comptés pour 100)", () => {
    expect(rankedAverage([4, null, 10, null])).toEqual({ value: 7, ranked: 2, total: 4 });
  });
  it("arrondit à 1 décimale", () => {
    expect(rankedAverage([1, 2, 2]).value).toBe(1.7);
  });
  it("aucun mot-clé classé : valeur null (pas 100)", () => {
    expect(rankedAverage([null, undefined])).toEqual({ value: null, ranked: 0, total: 2 });
  });
  it("liste vide : null, 0 sur 0", () => {
    expect(rankedAverage([])).toEqual({ value: null, ranked: 0, total: 0 });
  });
  it("la définition affichée le dit", () => {
    expect(RANKED_AVERAGE_DEFINITION).toContain("Hors top 100");
  });
});

describe("rankedBasisLabel", () => {
  it("« N classés sur M »", () => {
    expect(rankedBasisLabel({ ranked: 3, total: 5 })).toBe("3 classés sur 5");
    expect(rankedBasisLabel({ ranked: 1, total: 5 })).toBe("1 classé sur 5");
  });
  it("aucun classé / aucun relevé", () => {
    expect(rankedBasisLabel({ ranked: 0, total: 4 })).toBe("aucun classé sur 4");
    expect(rankedBasisLabel({ ranked: 0, total: 0 })).toBe("aucun mot-clé relevé");
  });
});
