import { describe, expect, it } from "vitest";
import { allIntegers, alignPrevious, areaPath, linePath, nearestIndex, niceScale, niceStep, seriesExtent, tickCountForWidth, tickIndices } from "./chart-math";

describe("niceStep", () => {
  it("choisit 1, 2, 5 fois une puissance de 10", () => {
    expect(niceStep(100)).toBe(50);
    expect(niceStep(10)).toBe(5);
    expect(niceStep(8)).toBe(2);
    expect(niceStep(1)).toBe(0.5);
    expect(niceStep(0.3)).toBe(0.1);
  });
  it("retombe sur 1 pour une plage invalide", () => {
    expect(niceStep(0)).toBe(1);
    expect(niceStep(NaN)).toBe(1);
    expect(niceStep(-5)).toBe(1);
  });
});

describe("niceScale", () => {
  it("englobe les données avec des repères ronds", () => {
    const s = niceScale(0, 87);
    expect(s.min).toBe(0);
    expect(s.max).toBeGreaterThanOrEqual(87);
    expect(s.ticks.every((t) => Number.isInteger(Math.round((t / s.step) * 1e6) / 1e6))).toBe(true);
  });
  it("inclut zéro sur demande", () => expect(niceScale(40, 90, 4, { includeZero: true }).min).toBe(0));
  it("ne force pas zéro par défaut (position)", () => {
    const s = niceScale(3.2, 9.8);
    expect(s.min).toBeGreaterThan(0);
    expect(s.min).toBeLessThanOrEqual(3.2);
    expect(s.max).toBeGreaterThanOrEqual(9.8);
  });
  it("ouvre une plage nulle", () => {
    const flat = niceScale(5, 5);
    expect(flat.min).toBeLessThan(5);
    expect(flat.max).toBeGreaterThan(5);
    expect(niceScale(0, 0).ticks.length).toBeGreaterThan(1);
  });
  it("graduations entières pour des comptes (integer)", () => {
    const s = niceScale(0, 2, 4, { integer: true });
    expect(s.step).toBe(1);
    expect(s.ticks).toEqual([0, 1, 2]);
    expect(niceScale(0, 1, 4, { includeZero: true, integer: true }).ticks).toEqual([0, 1]);
    expect(niceScale(0, 0, 4, { integer: true }).ticks.every(Number.isInteger)).toBe(true);
    // sans l'option, le pas reste fractionnaire
    expect(niceScale(0, 2).step).toBe(0.5);
  });
  it("garde les pas ronds habituels avec integer au-delà de 4", () => expect(niceScale(0, 87, 4, { integer: true }).step).toBe(niceScale(0, 87).step));
  it("évite les artefacts flottants", () => expect(niceScale(0, 0.3).ticks).toContain(0.3));
  it("accepte des bornes inversées ou invalides", () => {
    expect(niceScale(10, 0).max).toBeGreaterThanOrEqual(10);
    expect(niceScale(NaN, NaN).ticks.length).toBeGreaterThan(1);
  });
});

describe("linePath", () => {
  it("relie les points consécutifs", () => {
    expect(linePath([{ x: 0, y: 10 }, { x: 5, y: 20 }])).toBe("M0.0 10.0 L5.0 20.0");
  });
  it("crée un trou pour une valeur manquante", () => {
    const d = linePath([{ x: 0, y: 1 }, { x: 1, y: 2 }, { x: 2, y: null }, { x: 3, y: 4 }, { x: 4, y: 5 }]);
    expect(d).toBe("M0.0 1.0 L1.0 2.0 M3.0 4.0 L4.0 5.0");
  });
  it("garde visible un point isolé", () => {
    expect(linePath([{ x: 0, y: null }, { x: 1, y: 3 }, { x: 2, y: NaN }])).toBe("M1.0 3.0 L1.0 3.0");
  });
  it("renvoie une chaîne vide sans donnée", () => {
    expect(linePath([])).toBe("");
    expect(linePath([{ x: 0, y: null }])).toBe("");
  });
});

describe("areaPath", () => {
  it("ferme sur la ligne de base", () => {
    expect(areaPath([{ x: 0, y: 5 }, { x: 10, y: 3 }], 20)).toBe("M0.0 5.0 L10.0 3.0 L10.0 20.0 L0.0 20.0 Z");
  });
  it("ignore les points isolés et sépare les segments", () => {
    const d = areaPath([{ x: 0, y: 1 }, { x: 1, y: 2 }, { x: 2, y: null }, { x: 3, y: 4 }, { x: 4, y: null }], 9);
    expect(d.match(/Z/g)).toHaveLength(1);
  });
});

describe("tickIndices", () => {
  it("garde tous les points si peu nombreux", () => expect(tickIndices(5, 6)).toEqual([0, 1, 2, 3, 4]));
  it("répartit également, extrémités incluses", () => expect(tickIndices(29, 5)).toEqual([0, 7, 14, 21, 28]));
  it("gère 0 et 1 point", () => {
    expect(tickIndices(0, 4)).toEqual([]);
    expect(tickIndices(1, 4)).toEqual([0]);
  });
});

describe("tickCountForWidth", () => {
  it("borne entre 2 et 8", () => {
    expect(tickCountForWidth(100)).toBe(2);
    expect(tickCountForWidth(300)).toBe(4);
    expect(tickCountForWidth(2000)).toBe(8);
  });
});

describe("nearestIndex", () => {
  it("trouve le point le plus proche et borne", () => {
    expect(nearestIndex(0, 100, 11)).toBe(0);
    expect(nearestIndex(54, 100, 11)).toBe(5);
    expect(nearestIndex(-30, 100, 11)).toBe(0);
    expect(nearestIndex(500, 100, 11)).toBe(10);
  });
  it("gère les cas dégénérés", () => {
    expect(nearestIndex(10, 100, 1)).toBe(0);
    expect(nearestIndex(10, 0, 5)).toBe(0);
  });
});

describe("alignPrevious", () => {
  it("aligne par rang et complète par null", () => {
    expect(alignPrevious([{ value: 1 }, { value: 2 }], 3)).toEqual([{ value: 1 }, { value: 2 }, null]);
  });
  it("tronque une période précédente trop longue", () => expect(alignPrevious([1, 2, 3], 2)).toEqual([1, 2]));
  it("gère l'absence de période précédente", () => expect(alignPrevious(undefined, 2)).toEqual([null, null]));
});

describe("seriesExtent", () => {
  it("prend les extrêmes de plusieurs séries et ignore les valeurs invalides", () => {
    expect(seriesExtent([[3, null, 9], [1, NaN, 4], [Infinity]])).toEqual({ min: 1, max: 9 });
  });
  it("renvoie null sans valeur", () => {
    expect(seriesExtent([])).toBeNull();
    expect(seriesExtent([[null, NaN]])).toBeNull();
  });
});

describe("allIntegers", () => {
  it("reconnaît une série de comptes", () => {
    expect(allIntegers([0, 1, null, 3])).toBe(true);
    expect(allIntegers([0, 0.5])).toBe(false);
    expect(allIntegers([])).toBe(false);
    expect(allIntegers([null, NaN])).toBe(false);
  });
});
