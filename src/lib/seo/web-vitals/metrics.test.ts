import { describe, expect, it } from "vitest";
import { formatVitalValue, VITAL_DEVICE_LABELS, VITAL_METRIC_LABELS, VITAL_RATING_LABELS } from "./labels";
import { isVitalDevice, isVitalMetric, isVitalValueInBounds, rateVital, VITAL_DEVICES, VITAL_METRICS, VITAL_THRESHOLDS } from "./metrics";

describe("seuils officiels et classement", () => {
  it("reprend les seuils de web.dev / web-vitals", () => {
    expect(VITAL_THRESHOLDS).toEqual({ LCP: [2500, 4000], INP: [200, 500], CLS: [0.1, 0.25], FCP: [1800, 3000], TTFB: [800, 1800] });
  });

  it.each([
    ["LCP", 0, "good"],
    ["LCP", 2500, "good"],
    ["LCP", 2501, "needs-improvement"],
    ["LCP", 4000, "needs-improvement"],
    ["LCP", 4000.1, "poor"],
    ["INP", 200, "good"],
    ["INP", 201, "needs-improvement"],
    ["INP", 501, "poor"],
    ["CLS", 0, "good"],
    ["CLS", 0.1, "good"],
    ["CLS", 0.1001, "needs-improvement"],
    ["CLS", 0.25, "needs-improvement"],
    ["CLS", 0.26, "poor"],
    ["FCP", 1800, "good"],
    ["FCP", 3001, "poor"],
    ["TTFB", 800, "good"],
    ["TTFB", 1800, "needs-improvement"],
    ["TTFB", 1801, "poor"],
  ] as const)("%s = %s → %s", (metric, value, rating) => {
    expect(rateVital(metric, value)).toBe(rating);
  });

  it("listes fermées des métriques et appareils", () => {
    expect(VITAL_METRICS).toEqual(["LCP", "INP", "CLS", "FCP", "TTFB"]);
    expect(VITAL_DEVICES).toEqual(["desktop", "mobile", "tablet"]);
    expect(isVitalMetric("LCP")).toBe(true);
    expect(isVitalMetric("lcp")).toBe(false);
    expect(isVitalMetric("__proto__")).toBe(false);
    expect(isVitalDevice("tablet")).toBe(true);
    expect(isVitalDevice("tv")).toBe(false);
  });

  it("bornes : nombres finis, positifs, sous le plafond de la métrique", () => {
    expect(isVitalValueInBounds("LCP", 120_000)).toBe(true);
    expect(isVitalValueInBounds("LCP", 120_001)).toBe(false);
    expect(isVitalValueInBounds("INP", 60_001)).toBe(false);
    expect(isVitalValueInBounds("CLS", 10)).toBe(true);
    expect(isVitalValueInBounds("CLS", 10.5)).toBe(false);
    expect(isVitalValueInBounds("TTFB", -1)).toBe(false);
    expect(isVitalValueInBounds("FCP", Number.NaN)).toBe(false);
    expect(isVitalValueInBounds("FCP", Number.POSITIVE_INFINITY)).toBe(false);
    expect(isVitalValueInBounds("FCP", "100")).toBe(false);
  });
});

describe("libellés", () => {
  it("couvre chaque métrique, appareil et note", () => {
    for (const m of VITAL_METRICS) expect(VITAL_METRIC_LABELS[m]).toBeTruthy();
    for (const d of VITAL_DEVICES) expect(VITAL_DEVICE_LABELS[d]).toBeTruthy();
    expect(VITAL_RATING_LABELS["needs-improvement"]).toBe("À améliorer");
  });

  it("formate les valeurs en français", () => {
    const norm = (s: string) => s.replace(/ | /g, " ");
    expect(norm(formatVitalValue("LCP", 2412))).toBe("2,4 s");
    expect(norm(formatVitalValue("INP", 180.4))).toBe("180 ms");
    expect(formatVitalValue("CLS", 0.08)).toBe("0,08");
    expect(formatVitalValue("TTFB", null)).toBe("—");
  });
});
