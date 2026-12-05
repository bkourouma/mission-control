import { describe, expect, it } from "vitest";
import { ctrAt, ctrFromCurve, isValidCurvePoints, standardCurvePoints } from "@/lib/seo/rank-ctr";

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

describe("ctrFromCurve (courbe calibrée)", () => {
  const half = standardCurvePoints().map((v) => v / 2);

  it("positions 1 à 20 : les points fournis ; même arrondi et mêmes bornes que ctrAt", () => {
    const ctr = ctrFromCurve(half);
    expect(ctr(1)).toBe(0.15);
    expect(ctr(1.4)).toBe(0.15);
    expect(ctr(20)).toBe(0.0025);
    expect(ctr(null)).toBe(0);
    expect(ctr(0)).toBe(0);
    expect(ctr(101)).toBe(0);
    expect(ctr(Number.NaN)).toBe(0);
  });

  it("au-delà de 20 : valeur standard, sans jamais dépasser la valeur calibrée de la position 20", () => {
    const low = [...half.slice(0, 19), 0.002];
    const ctr = ctrFromCurve(low);
    expect(ctr(21)).toBe(0.002); // standard 0,003 plafonné à 0,002
    expect(ctr(60)).toBe(0.001); // standard 0,001 sous le plafond
    expect(ctrFromCurve(half)(21)).toBe(0.0025);
    const values = Array.from({ length: 100 }, (_, i) => ctr(i + 1));
    for (let i = 1; i < values.length; i++) expect(values[i]).toBeLessThanOrEqual(values[i - 1]);
  });

  it("points absents ou invalides : courbe standard (ctrAt) ; courbe standard fournie : mêmes valeurs que ctrAt", () => {
    expect(ctrFromCurve(null)).toBe(ctrAt);
    expect(ctrFromCurve([0.3, 0.2])).toBe(ctrAt);
    expect(ctrFromCurve([...half.slice(0, 19), 2])).toBe(ctrAt);
    const std = ctrFromCurve(standardCurvePoints());
    for (let p = 1; p <= 100; p++) expect(std(p)).toBe(ctrAt(p));
  });

  it("isValidCurvePoints : 20 nombres finis entre 0 et 1", () => {
    expect(isValidCurvePoints(standardCurvePoints())).toBe(true);
    expect(isValidCurvePoints([])).toBe(false);
    expect(isValidCurvePoints("[]")).toBe(false);
    expect(isValidCurvePoints([...half.slice(0, 19), -0.1])).toBe(false);
  });
});
