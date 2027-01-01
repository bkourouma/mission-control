import { describe, expect, it } from "vitest";
import { formatUsdNumber } from "./format-usd";

describe("formatUsdNumber", () => {
  it("4 décimales sous 0,01 $ : 0,0066 ne devient jamais 0,007", () => {
    expect(formatUsdNumber(0.0066)).toBe("0,0066");
    expect(formatUsdNumber(0.004)).toBe("0,004");
    expect(formatUsdNumber(0.004, 2)).toBe("0,004");
  });
  it("au-delà : 3 décimales, ou 2 au choix", () => {
    expect(formatUsdNumber(0.0198)).toBe("0,020");
    expect(formatUsdNumber(0.018, 2)).toBe("0,018");
    expect(formatUsdNumber(50, 2)).toBe("50,00");
    expect(formatUsdNumber(0)).toBe("0,000");
  });
});
