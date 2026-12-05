import { describe, expect, it } from "vitest";
import { clicksTrend, isDecliningClicks } from "@/lib/seo/gsc-decline-rule";

describe("règle de déclin unique", () => {
  it("borne des 20 clics précédents", () => {
    expect(isDecliningClicks(0, 19)).toBe(false);
    expect(isDecliningClicks(10, 20)).toBe(true);
  });
  it("borne des 10 clics perdus", () => {
    expect(isDecliningClicks(21, 30)).toBe(false); // 9 clics
    expect(isDecliningClicks(20, 30)).toBe(true); // 10 clics, 33 %
    expect(isDecliningClicks(90, 100)).toBe(false); // 10 clics mais 10 %
  });
  it("borne des 30 %", () => {
    expect(isDecliningClicks(28, 40)).toBe(true); // 30 % pile
    expect(isDecliningClicks(29, 40)).toBe(false);
    expect(isDecliningClicks(60, 50)).toBe(false);
    expect(isDecliningClicks(Number.NaN, 50)).toBe(false);
  });
  it("variation relative", () => {
    expect(clicksTrend(5, 10)).toBe(-0.5);
    expect(clicksTrend(5, 0)).toBeNull();
  });
});
