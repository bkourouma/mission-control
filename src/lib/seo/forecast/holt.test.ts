import { describe, expect, it } from "vitest";
import { HORIZON, chooseParams, holtFit, holtForecast } from "./holt";

const FIXED = [100, 110, 95, 120, 130, 125, 140, 135, 150, 160, 155, 170, 165, 180];

describe("holtForecast", () => {
  it("renvoie null sous 12 semaines et accepte exactement 12", () => {
    expect(holtForecast(Array(11).fill(50))).toBeNull();
    expect(holtForecast(Array(12).fill(50))).not.toBeNull();
  });

  it("série constante : prévision constante, intervalle nul", () => {
    const r = holtForecast(Array(20).fill(80))!;
    expect(r.points).toHaveLength(HORIZON);
    for (const p of r.points) {
      expect(p.value).toBeCloseTo(80, 6);
      expect(p.low).toBeCloseTo(80, 6);
      expect(p.high).toBeCloseTo(80, 6);
    }
  });

  it("tendance linéaire : la prévision continue de monter en s'amortissant", () => {
    const series = Array.from({ length: 20 }, (_, i) => 100 + 10 * i);
    const r = holtForecast(series)!;
    const v = r.points.map((p) => p.value);
    expect(v[0]).toBeGreaterThan(series[19]);
    for (let i = 1; i < v.length; i++) expect(v[i]).toBeGreaterThanOrEqual(v[i - 1]);
    const steps = v.slice(1).map((x, i) => x - v[i]);
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeLessThan(steps[i - 1] + 1e-9);
    // Amortie : bien en dessous de la droite non amortie (290 + 10 × 12 = 310 + ...).
    expect(v[11]).toBeLessThan(series[19] + 10 * 12);
  });

  it("valeurs figées pour une série fixe (non-régression numérique, 1e-6)", () => {
    const r = holtForecast(FIXED)!;
    expect(r.params).toEqual({ alpha: 0.1, beta: 0.3, phi: 0.98 });
    expect(r.sigma).toBeCloseTo(7.396510343468022, 6);
    const frozen: Array<[number, number, number, number]> = [
      [1, 181.13754449303394, 171.65853508279568, 190.6165539032722],
      [6, 204.98684385936437, 181.7681075372405, 228.20558018148824],
      [12, 230.60108615459103, 197.76483434667864, 263.4373379625034],
    ];
    for (const [h, value, low, high] of frozen) {
      const p = r.points[h - 1];
      expect(p.value).toBeCloseTo(value, 6);
      expect(p.low).toBeCloseTo(low, 6);
      expect(p.high).toBeCloseTo(high, 6);
    }
  });

  it("jamais négatif sur une série qui chute vers 0", () => {
    const series = Array.from({ length: 16 }, (_, i) => Math.max(0, 200 - 15 * i));
    const r = holtForecast(series)!;
    for (const p of r.points) {
      expect(p.value).toBeGreaterThanOrEqual(0);
      expect(p.low).toBeGreaterThanOrEqual(0);
      expect(p.high).toBeGreaterThanOrEqual(p.value);
    }
  });

  it("l'intervalle s'élargit avec l'horizon", () => {
    const r = holtForecast(FIXED)!;
    const widths = r.points.map((p) => p.high - p.low);
    for (let i = 1; i < widths.length; i++) expect(widths[i]).toBeGreaterThan(widths[i - 1]);
  });

  it("est déterministe et refuse les valeurs non finies", () => {
    expect(holtForecast(FIXED)).toEqual(holtForecast(FIXED));
    expect(holtForecast([...FIXED.slice(0, 13), Number.NaN])).toBeNull();
  });
});

describe("holtFit / chooseParams", () => {
  it("les erreurs à un pas sont nombreuses n-1 et le choix minimise la SSE", () => {
    const params = chooseParams(FIXED);
    const best = holtFit(FIXED, params);
    expect(best.errors).toHaveLength(FIXED.length - 1);
    expect(best.sse).toBeLessThanOrEqual(holtFit(FIXED, { alpha: 0.1, beta: 0.05, phi: 0.8 }).sse + 1e-9);
  });
});
