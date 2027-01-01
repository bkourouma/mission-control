import { describe, expect, it } from "vitest";
import { formatUsd, formatUsdNumber } from "./format-usd";

describe("formatUsdNumber", () => {
  it("4 décimales sous 0,01 $ : 0,0066 ne devient jamais 0,007", () => {
    expect(formatUsdNumber(0.0066)).toBe("0,0066");
    expect(formatUsdNumber(0.004)).toBe("0,004");
    expect(formatUsdNumber(0.04)).toBe("0,04");
  });
  it("au-delà : au moins 2 décimales, jusqu'à 3", () => {
    expect(formatUsdNumber(0.0198)).toBe("0,02");
    expect(formatUsdNumber(0.018)).toBe("0,018");
    expect(formatUsdNumber(12.5)).toBe("12,50");
    expect(formatUsdNumber(0)).toBe("0,00");
    expect(formatUsd(0.04, " ")).toBe("0,04 $");
  });
  it("montant absent ou illisible : « montant inconnu », sans exception", () => {
    for (const v of [null, undefined, Number.NaN, Infinity]) expect(formatUsd(v)).toBe("montant inconnu");
  });
});
