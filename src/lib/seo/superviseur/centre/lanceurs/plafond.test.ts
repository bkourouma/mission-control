import { describe, expect, it } from "vitest";
import { depassePlafond, formatUsd } from "./plafond";

describe("depassePlafond (fail-closed)", () => {
  it("accepte un coût inférieur ou égal au plafond (marge d'arrondi)", () => {
    expect(depassePlafond(0.4, 0.5)).toBe(false);
    expect(depassePlafond(0.5, 0.5)).toBe(false);
    expect(depassePlafond(0.1 + 0.2, 0.3)).toBe(false);
    expect(depassePlafond(0, 0)).toBe(false);
  });
  it("refuse un coût supérieur", () => {
    expect(depassePlafond(0.51, 0.5)).toBe(true);
  });
  it("refuse tout ce qui n'est pas un nombre fini : NaN, Infinity, null, undefined", () => {
    for (const mauvais of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, null, undefined]) {
      expect(depassePlafond(0.1, mauvais)).toBe(true);
      expect(depassePlafond(mauvais, 5)).toBe(true);
    }
  });
});

describe("formatUsd", () => {
  it("formate en français et n'affiche jamais NaN", () => {
    expect(formatUsd(0.12)).toBe("0,120 $");
    expect(formatUsd(Number.NaN)).toBe("montant invalide");
    expect(formatUsd(null)).toBe("montant invalide");
  });
});
