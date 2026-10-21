import { describe, expect, it } from "vitest";
import { aggregateDays, computeRowChanges, fillDays, metricDelta, overviewTotals, relativeChange, totalsFromSums, type DayMetrics } from "@/lib/seo/gsc-queries";

const day = (date: string, clicks: number, impressions: number, position: number): DayMetrics => ({ date, clicks, impressions, position });

describe("agrégation pure", () => {
  it("somme les clics et impressions, recalcule le ctr, pondère la position", () => {
    const t = aggregateDays([day("2026-10-01", 10, 100, 2), day("2026-10-02", 30, 300, 6)]);
    expect(t).toEqual({ clicks: 40, impressions: 400, ctr: 0.1, position: 5 });
  });

  it("renvoie des zéros sans impression", () => {
    expect(aggregateDays([])).toEqual({ clicks: 0, impressions: 0, ctr: 0, position: 0 });
    expect(totalsFromSums(0, 0, 0).position).toBe(0);
  });
});

describe("remplissage des jours", () => {
  const range = { from: "2026-10-01", to: "2026-10-03" };
  const byDate = new Map([["2026-10-02", day("2026-10-02", 5, 50, 3.5)]]);

  it("clics et impressions : 0 les jours sans donnée", () => {
    expect(fillDays(range, byDate, "clicks").map((p) => p.value)).toEqual([0, 5, 0]);
    expect(fillDays(range, byDate, "impressions").map((p) => p.value)).toEqual([0, 50, 0]);
  });

  it("ctr et position : null les jours sans donnée", () => {
    expect(fillDays(range, byDate, "ctr").map((p) => p.value)).toEqual([null, 0.1, null]);
    expect(fillDays(range, byDate, "position").map((p) => p.value)).toEqual([null, 3.5, null]);
    expect(fillDays(range, byDate, "position").map((p) => p.date)).toEqual(["2026-10-01", "2026-10-02", "2026-10-03"]);
  });
});

describe("variations", () => {
  it("relative, null si précédent absent ou nul", () => {
    expect(relativeChange(15, 10)).toBeCloseTo(0.5);
    expect(relativeChange(5, 0)).toBeNull();
    expect(relativeChange(5, null)).toBeNull();
  });

  it("ligne : position en différence absolue", () => {
    const cur = { clicks: 20, impressions: 200, ctr: 0.1, position: 4 };
    const prev = { clicks: 10, impressions: 100, ctr: 0.1, position: 6 };
    const c = computeRowChanges(cur, prev);
    expect(c.clicksChange).toBeCloseTo(1);
    expect(c.ctrChange).toBeCloseTo(0);
    expect(c.positionDiff).toBe(-2);
    expect(computeRowChanges(cur, null)).toEqual({ clicksChange: null, impressionsChange: null, ctrChange: null, positionDiff: null });
  });
});

describe("totaux du résumé", () => {
  const cur = { clicks: 40, impressions: 400, ctr: 0.1, position: 5 };
  const prev = { clicks: 20, impressions: 400, ctr: 0.05, position: 4 };

  it("variation relative, sauf la position : différence absolue", () => {
    const t = overviewTotals(cur, prev);
    expect(t.clicks).toEqual({ current: 40, previous: 20, change: 1 });
    expect(t.impressions).toEqual({ current: 400, previous: 400, change: 0 });
    expect(t.ctr.change).toBeCloseTo(1);
    expect(t.position).toEqual({ current: 5, previous: 4, change: 1 });
    expect(overviewTotals({ ...cur, position: 3 }, prev).position.change).toBe(-1);
  });

  it("sans comparaison ou sans jour précédent : previous et change null (pas 0)", () => {
    const t = overviewTotals(cur, null);
    for (const m of ["clicks", "impressions", "ctr", "position"] as const) expect(t[m]).toMatchObject({ previous: null, change: null });
    expect(t.clicks.current).toBe(40);
  });

  it("période courante sans impression : ctr et position null, clics et impressions 0", () => {
    const t = overviewTotals(totalsFromSums(0, 0, 0), prev);
    expect(t.clicks).toEqual({ current: 0, previous: 20, change: -1 });
    expect(t.ctr).toEqual({ current: null, previous: 0.05, change: null });
    expect(t.position).toEqual({ current: null, previous: 4, change: null });
  });

  it("metricDelta : précédent nul donne une variation relative nulle mais une différence de position définie", () => {
    expect(metricDelta("clicks", 5, 0)).toEqual({ current: 5, previous: 0, change: null });
    expect(metricDelta("position", 5, 0)).toEqual({ current: 5, previous: 0, change: 5 });
  });
});
