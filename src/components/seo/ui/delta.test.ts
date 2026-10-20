import { describe, expect, it } from "vitest";
import { deltaDirection, deltaTone, relativeChange } from "./delta";

describe("relativeChange", () => {
  it("calcule la variation relative", () => {
    expect(relativeChange(112, 100)).toBeCloseTo(0.12);
    expect(relativeChange(50, 100)).toBeCloseTo(-0.5);
    expect(relativeChange(5, -10)).toBeCloseTo(1.5);
  });
  it("renvoie null si la période précédente est nulle ou absente", () => {
    expect(relativeChange(10, 0)).toBeNull();
    expect(relativeChange(10, null)).toBeNull();
    expect(relativeChange(10, undefined)).toBeNull();
    expect(relativeChange(null, 10)).toBeNull();
    expect(relativeChange(0, 0)).toBeNull();
  });
  it("renvoie null pour les valeurs non finies", () => {
    expect(relativeChange(NaN, 10)).toBeNull();
    expect(relativeChange(10, Infinity)).toBeNull();
  });
});

describe("deltaDirection", () => {
  it("détecte le sens", () => {
    expect(deltaDirection(0.1)).toBe("up");
    expect(deltaDirection(-0.1)).toBe("down");
  });
  it("est stable sous 0,5 % ou si absent", () => {
    expect(deltaDirection(0.004)).toBe("flat");
    expect(deltaDirection(-0.0049)).toBe("flat");
    expect(deltaDirection(0.005)).toBe("up");
    expect(deltaDirection(null)).toBe("flat");
    expect(deltaDirection(NaN)).toBe("flat");
  });
});

describe("deltaTone", () => {
  it("une hausse est bonne, une baisse est mauvaise", () => {
    expect(deltaTone(0.1)).toBe("good");
    expect(deltaTone(-0.1)).toBe("bad");
  });
  it("s'inverse pour la position", () => {
    expect(deltaTone(-0.1, { invert: true })).toBe("good");
    expect(deltaTone(0.1, { invert: true })).toBe("bad");
  });
  it("est neutre sous le seuil ou sans donnée", () => {
    expect(deltaTone(0.004)).toBe("neutral");
    expect(deltaTone(-0.004, { invert: true })).toBe("neutral");
    expect(deltaTone(null)).toBe("neutral");
  });
});
