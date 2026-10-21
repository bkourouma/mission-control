import { describe, expect, it } from "vitest";
import { CTR_TOTAL, ctrAt } from "@/lib/seo/rank-ctr";

describe("ctrAt", () => {
  it("position 1 = 0,30 et valeurs fixes du top 10", () => {
    expect(ctrAt(1)).toBe(0.3);
    expect(ctrAt(2)).toBe(0.15);
    expect(ctrAt(3)).toBe(0.1);
    expect(ctrAt(10)).toBe(0.018);
  });

  it("11 à 20 : de 0,010 à 0,005 ; 21 à 50 : 0,003 ; 51 à 100 : 0,001", () => {
    expect(ctrAt(11)).toBe(0.01);
    expect(ctrAt(20)).toBe(0.005);
    expect(ctrAt(21)).toBe(0.003);
    expect(ctrAt(50)).toBe(0.003);
    expect(ctrAt(51)).toBe(0.001);
    expect(ctrAt(100)).toBe(0.001);
  });

  it("décroît (au sens large) de 1 à 100", () => {
    for (let p = 2; p <= 100; p++) expect(ctrAt(p)).toBeLessThanOrEqual(ctrAt(p - 1));
    expect(ctrAt(10)).toBeGreaterThan(ctrAt(11));
    expect(ctrAt(100)).toBeGreaterThan(0);
  });

  it("null, hors bornes et non numérique = 0 ; la position est arrondie", () => {
    expect(ctrAt(null)).toBe(0);
    expect(ctrAt(undefined)).toBe(0);
    expect(ctrAt(0)).toBe(0);
    expect(ctrAt(-3)).toBe(0);
    expect(ctrAt(101)).toBe(0);
    expect(ctrAt(Number.NaN)).toBe(0);
    expect(ctrAt(1.4)).toBe(0.3);
    expect(ctrAt(1.6)).toBe(0.15);
    expect(ctrAt(100.4)).toBe(0.001);
  });

  it("CTR_TOTAL est la somme réelle des taux de 1 à 100", () => {
    let sum = 0;
    for (let p = 1; p <= 100; p++) sum += ctrAt(p);
    expect(CTR_TOTAL).toBeCloseTo(sum, 10);
    expect(CTR_TOTAL).toBeGreaterThan(0.9);
    expect(CTR_TOTAL).toBeLessThan(1.2);
  });
});
