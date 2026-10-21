import { describe, expect, it } from "vitest";
import { rateVital } from "./types-speed";

describe("rateVital", () => {
  it.each([
    ["lcp", 2500, "good"],
    ["lcp", 2501, "needs-improvement"],
    ["lcp", 4000, "needs-improvement"],
    ["lcp", 4001, "poor"],
    ["inp", 200, "good"],
    ["inp", 500, "needs-improvement"],
    ["inp", 501, "poor"],
    ["cls", 0.1, "good"],
    ["cls", 0.25, "needs-improvement"],
    ["cls", 0.26, "poor"],
    ["tbt", 200, "good"],
    ["tbt", 600, "needs-improvement"],
    ["tbt", 601, "poor"],
    ["labScore", 90, "good"],
    ["labScore", 89, "needs-improvement"],
    ["labScore", 50, "needs-improvement"],
    ["labScore", 49, "poor"],
  ] as const)("%s = %s -> %s", (metric, value, rating) => {
    expect(rateVital(metric, value)).toBe(rating);
  });
});
