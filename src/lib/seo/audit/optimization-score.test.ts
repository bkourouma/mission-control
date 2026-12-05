import { describe, expect, it } from "vitest";
import { computeOptimizationScore, optimizationDensity, OPTIMIZATION_WEIGHTS } from "./optimization-score";

const base = { errorCount: 0, warningCount: 0, noticeCount: 0, pagesCounted: 100 };

describe("computeOptimizationScore", () => {
  it("vaut 100 sans aucun problème", () => {
    expect(computeOptimizationScore(base)).toBe(100);
  });

  it("ne dépasse jamais 99,9 avec un seul problème, même sur un très grand site", () => {
    expect(computeOptimizationScore({ ...base, noticeCount: 1, pagesCounted: 10_000_000 })).toBe(99.9);
    expect(computeOptimizationScore({ ...base, errorCount: 1, pagesCounted: 10_000_000 })).toBe(99.9);
  });

  it("est nul sans page comptée", () => {
    expect(computeOptimizationScore({ ...base, pagesCounted: 0 })).toBeNull();
    expect(computeOptimizationScore({ ...base, errorCount: 5, pagesCounted: 0 })).toBeNull();
  });

  it("donne les exemples chiffrés", () => {
    expect(computeOptimizationScore({ ...base, warningCount: 100 })).toBe(74.1);
    expect(computeOptimizationScore({ ...base, errorCount: 100 })).toBe(36.8);
  });

  it("une erreur pèse plus qu'un avertissement, qui pèse plus qu'une remarque", () => {
    const e = computeOptimizationScore({ ...base, errorCount: 10 }) as number;
    const w = computeOptimizationScore({ ...base, warningCount: 10 }) as number;
    const n = computeOptimizationScore({ ...base, noticeCount: 10 }) as number;
    expect(e).toBeLessThan(w);
    expect(w).toBeLessThan(n);
    expect(OPTIMIZATION_WEIGHTS.ERROR).toBeGreaterThan(OPTIMIZATION_WEIGHTS.WARNING);
    expect(OPTIMIZATION_WEIGHTS.WARNING).toBeGreaterThan(OPTIMIZATION_WEIGHTS.NOTICE);
  });

  it("est monotone : ajouter un problème ne fait jamais monter le score, et baisse la densité d'exponentielle avant arrondi", () => {
    for (const key of ["errorCount", "warningCount", "noticeCount"] as const) {
      let prevDensity = -1;
      let prev = 101;
      for (let k = 0; k <= 60; k++) {
        const input = { ...base, [key]: k };
        const d = optimizationDensity(input) as number;
        const s = computeOptimizationScore(input) as number;
        expect(d).toBeGreaterThan(prevDensity); // strictement croissante : le score avant arrondi baisse strictement
        expect(s).toBeLessThanOrEqual(prev);
        prevDensity = d;
        prev = s;
      }
    }
  });

  it("ramène les entrées invalides ou négatives à 0", () => {
    expect(computeOptimizationScore({ errorCount: -5, warningCount: Number.NaN, noticeCount: Infinity, pagesCounted: 10 })).toBe(100);
    expect(computeOptimizationScore({ ...base, pagesCounted: -3 })).toBeNull();
  });
});
