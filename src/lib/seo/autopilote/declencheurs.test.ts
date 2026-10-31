import { describe, expect, it } from "vitest";
import { gscChangeMagnitude, GSC_POSITION_MIN_IMPRESSIONS, isGscChangeSignificant } from "./declencheurs";
import { GSC_SIGNIFICANCE, type GscWindow } from "./types";

/** Seuils de « changement Search Console significatif » (fonction pure). */

const w = (clicks: number, impressions: number, position: number | null): GscWindow => ({ clicks, impressions, position });
// Fenêtre précédente de référence : assez grosse pour que les variations comptent, position stable.
const PREV = w(100, 1000, 10);

describe("isGscChangeSignificant : clics", () => {
  it("vrai exactement au seuil (+20 %) et en baisse de 20 %", () => {
    expect(isGscChangeSignificant(w(120, 1000, 10), PREV)).toBe(true);
    expect(isGscChangeSignificant(w(80, 1000, 10), PREV)).toBe(true);
  });
  it("faux juste en dessous du seuil", () => {
    expect(isGscChangeSignificant(w(119, 1000, 10), PREV)).toBe(false);
    expect(isGscChangeSignificant(w(81, 1000, 10), PREV)).toBe(false);
  });
  it("petit site : sous le minimum de clics précédents, la variation ne compte pas (même exactement au minimum moins un)", () => {
    expect(isGscChangeSignificant(w(100, 1000, 10), w(49, 1000, 10))).toBe(false);
    expect(isGscChangeSignificant(w(10, 1000, 10), w(49, 1000, 10))).toBe(false);
  });
  it("le minimum de clics précédents est inclusif", () => {
    expect(isGscChangeSignificant(w(60, 1000, 10), w(50, 1000, 10))).toBe(true);
  });
});

describe("isGscChangeSignificant : impressions", () => {
  const prev = w(10, 1000, 10);
  it("vrai exactement au seuil (+30 %) et en baisse de 30 %", () => {
    expect(isGscChangeSignificant(w(10, 1300, 10), prev)).toBe(true);
    expect(isGscChangeSignificant(w(10, 700, 10), prev)).toBe(true);
  });
  it("faux juste en dessous du seuil", () => {
    expect(isGscChangeSignificant(w(10, 1299, 10), prev)).toBe(false);
    expect(isGscChangeSignificant(w(10, 701, 10), prev)).toBe(false);
  });
  it("petit site : sous le minimum d'impressions précédentes, la variation ne compte pas", () => {
    expect(isGscChangeSignificant(w(10, 2000, 10), w(10, 499, 10))).toBe(false);
  });
  it("le minimum d'impressions précédentes est inclusif", () => {
    expect(isGscChangeSignificant(w(10, 650, 10), w(10, 500, 10))).toBe(true);
  });
});

describe("isGscChangeSignificant : position", () => {
  it("vrai exactement au seuil (3 rangs), en gain comme en perte", () => {
    expect(isGscChangeSignificant(w(100, 1000, 13), PREV)).toBe(true);
    expect(isGscChangeSignificant(w(100, 1000, 7), PREV)).toBe(true);
  });
  it("faux juste en dessous du seuil", () => {
    expect(isGscChangeSignificant(w(100, 1000, 12.9), PREV)).toBe(false);
    expect(isGscChangeSignificant(w(100, 1000, 7.1), PREV)).toBe(false);
  });
  it("une position nulle d'un côté ou de l'autre ne compte pas", () => {
    expect(isGscChangeSignificant(w(100, 1000, null), PREV)).toBe(false);
    expect(isGscChangeSignificant(w(100, 1000, 40), w(100, 1000, null))).toBe(false);
    expect(isGscChangeSignificant(w(100, 1000, null), w(100, 1000, null))).toBe(false);
  });
});

describe("isGscChangeSignificant : général", () => {
  it("faux quand rien ne bouge, et sans division par zéro sur une période précédente vide", () => {
    expect(isGscChangeSignificant(PREV, PREV)).toBe(false);
    expect(isGscChangeSignificant(w(5, 50, 3), w(0, 0, null))).toBe(false);
    expect(isGscChangeSignificant(w(5, 50, 3), w(0, 0, null), { ...GSC_SIGNIFICANCE, minPreviousClicks: 0, minPreviousImpressions: 0 })).toBe(false);
  });
  it("accepte des seuils personnalisés", () => {
    expect(isGscChangeSignificant(w(110, 1000, 10), PREV, { ...GSC_SIGNIFICANCE, clicksDeltaRatio: 0.1 })).toBe(true);
    expect(isGscChangeSignificant(w(100, 1000, 11), PREV, { ...GSC_SIGNIFICANCE, positionDelta: 1 })).toBe(true);
  });
});

describe("position : minimum d'impressions dans CHAQUE fenêtre", () => {
  it("constante nommée à 50 impressions", () => {
    expect(GSC_POSITION_MIN_IMPRESSIONS).toBe(50);
  });
  it("sous le minimum d'un côté ou de l'autre, la variation de position ne compte pas", () => {
    expect(isGscChangeSignificant(w(100, 49, 13), w(100, 49, 10))).toBe(false);
    expect(isGscChangeSignificant(w(100, 49, 13), w(100, 60, 10))).toBe(false);
    expect(isGscChangeSignificant(w(100, 60, 13), w(100, 49, 10))).toBe(false);
  });
  it("au minimum des deux côtés, elle compte (seuil inclusif)", () => {
    expect(isGscChangeSignificant(w(100, 50, 13), w(100, 50, 10))).toBe(true);
  });
});

describe("gscChangeMagnitude", () => {
  it("0 si non significatif, au moins 1 sinon, plus grand rapport variation / seuil", () => {
    expect(gscChangeMagnitude(w(100, 1000, 10), PREV)).toBe(0);
    expect(gscChangeMagnitude(w(120, 1000, 10), PREV)).toBeCloseTo(1, 10);
    expect(gscChangeMagnitude(w(200, 1000, 10), PREV)).toBeCloseTo(5, 10); // +100 % de clics pour un seuil de 20 %
    expect(gscChangeMagnitude(w(100, 1000, 16), PREV)).toBeCloseTo(2, 10); // 6 rangs pour un seuil de 3
  });
});

