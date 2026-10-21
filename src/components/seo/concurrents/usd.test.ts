import { describe, expect, it } from "vitest";
import { formatUsd, formatUsdRound } from "./usd";

describe("formatUsd", () => {
  it("3 décimales sous 1 $", () => {
    expect(formatUsd(0.036)).toBe("0,036 $");
    expect(formatUsd(0)).toBe("0,000 $");
    expect(formatUsd(0.5)).toBe("0,500 $");
  });
  it("2 décimales à partir de 1 $", () => {
    expect(formatUsd(1)).toBe("1,00 $");
    expect(formatUsd(12.5)).toBe("12,50 $");
    expect(formatUsd(0.9999)).toBe("1,00 $");
  });
  it("sépare les milliers", () => {
    expect(formatUsd(1234.5)).toMatch(/^1\s234,50 \$$/);
  });
  it("valeur absente ou invalide", () => {
    expect(formatUsd(null)).toBe("—");
    expect(formatUsd(Number.NaN)).toBe("—");
  });
});

describe("formatUsdRound", () => {
  it("sans décimales pour un montant rond", () => {
    expect(formatUsdRound(50)).toBe("50\u00a0$");
    expect(formatUsdRound(12.5)).toBe("12,50\u00a0$");
    expect(formatUsdRound(null)).toBe("—");
  });
});
