import { describe, expect, it } from "vitest";
import { estimateMonthlyCost } from "@/lib/seo/rank-cost";

describe("estimateMonthlyCost", () => {
  it("100 mots-clés, 2 appareils : 5,196 $ de positions", () => {
    const e = estimateMonthlyCost({ trackedKeywords: 100 });
    expect(e).toMatchObject({ trackedKeywords: 100, devices: 2, tasksPerWeek: 200, weeksPerMonth: 4.33, positionsUsd: 5.196, capUsd: 50 });
    // une requête Labs : 0,012 + 100 x 0,00012
    expect(e.metricsUsd).toBe(0.024);
    expect(e.totalUsd).toBe(5.22);
    expect(e.withinCap).toBe(true);
    expect(e.percentOfCap).toBe(10.44);
  });

  it("500 mots-clés, 2 appareils : environ 26 $ de positions", () => {
    const e = estimateMonthlyCost({ trackedKeywords: 500 });
    expect(e.positionsUsd).toBe(25.98);
    expect(e.metricsUsd).toBe(0.072);
    expect(e.withinCap).toBe(true);
  });

  it("métriques par lots de 700 : 1 500 mots-clés = 3 requêtes", () => {
    const e = estimateMonthlyCost({ trackedKeywords: 1500, devices: 1 });
    expect(e.metricsUsd).toBe(Math.round((3 * 0.012 + 1500 * 0.00012) * 1e6) / 1e6);
  });

  it("sans métriques, plafond dépassé, plafond personnalisé", () => {
    const e = estimateMonthlyCost({ trackedKeywords: 1000, includeMetrics: false });
    expect(e.metricsUsd).toBe(0);
    expect(e.totalUsd).toBe(e.positionsUsd);
    expect(e.withinCap).toBe(false);
    expect(e.percentOfCap).toBeGreaterThan(100);
    expect(estimateMonthlyCost({ trackedKeywords: 100, capUsd: 5 }).withinCap).toBe(false);
  });

  it("zéro mot-clé et valeurs absurdes : zéro", () => {
    expect(estimateMonthlyCost({ trackedKeywords: 0 })).toMatchObject({ positionsUsd: 0, metricsUsd: 0, totalUsd: 0, percentOfCap: 0, withinCap: true });
    expect(estimateMonthlyCost({ trackedKeywords: -5, devices: Number.NaN }).totalUsd).toBe(0);
  });

  it("plafond nul", () => {
    expect(estimateMonthlyCost({ trackedKeywords: 10, capUsd: 0 })).toMatchObject({ percentOfCap: 100, withinCap: false });
    expect(estimateMonthlyCost({ trackedKeywords: 0, capUsd: 0 }).percentOfCap).toBe(0);
  });
});
