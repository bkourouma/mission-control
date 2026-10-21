import { describe, expect, it } from "vitest";
import { ctrAt } from "@/lib/seo/rank-ctr";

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

  it("valeurs de référence aux bornes de chaque palier", () => {
    const expected: [number, number][] = [[1, 0.3], [2, 0.15], [10, 0.018], [11, 0.01], [15, 0.00778], [20, 0.005], [21, 0.003], [50, 0.003], [51, 0.001], [100, 0.001]];
    for (const [position, rate] of expected) expect(ctrAt(position)).toBeCloseTo(rate, 5);
  });

  it("courbe unique : monotone décroissante et strictement positive sur tout le top 100", () => {
    const values = Array.from({ length: 100 }, (_, i) => ctrAt(i + 1));
    for (let i = 1; i < values.length; i++) expect(values[i]).toBeLessThanOrEqual(values[i - 1]);
    expect(values.every((v) => v > 0)).toBe(true);
    expect(values[0]).toBe(0.3); // position 1 = 30 %
  });
});
