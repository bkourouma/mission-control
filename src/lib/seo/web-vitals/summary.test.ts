import { describe, expect, it } from "vitest";
import { OTHER_PAGES_PATH } from "./api-types";
import { buildVitalsSummary, emptyVitalsSummary, vitalsPeriodRange, type DayDeviceCell, type PageCell } from "./summary";

const agg = (samples: number, p75: number, good = samples, ni = 0, poor = 0) => ({
  samples,
  goodCount: good,
  needsImprovementCount: ni,
  poorCount: poor,
  p75WeightedSum: p75 * samples,
});

describe("période", () => {
  it("se termine aujourd'hui, jour courant inclus", () => {
    expect(vitalsPeriodRange("2026-12-05", 7)).toEqual({ from: "2026-11-29", to: "2026-12-05" });
    expect(vitalsPeriodRange("2026-03-01", 28)).toEqual({ from: "2026-02-02", to: "2026-03-01" });
  });
});

describe("synthèse", () => {
  it("vide : même forme, p75 nuls, une entrée par métrique, appareil et jour", () => {
    const s = emptyVitalsSummary(7, "2026-12-05");
    expect(s.hasData).toBe(false);
    expect(s.metrics.map((m) => [m.metric, m.p75, m.samples])).toEqual([
      ["LCP", null, 0],
      ["INP", null, 0],
      ["CLS", null, 0],
      ["FCP", null, 0],
      ["TTFB", null, 0],
    ]);
    expect(s.devices.map((d) => d.device)).toEqual(["desktop", "mobile", "tablet"]);
    expect(s.pages).toEqual([]);
    expect(s.trend).toHaveLength(7);
    expect(s.trend[0]).toEqual({
      day: "2026-11-29",
      p75: { LCP: null, INP: null, CLS: null, FCP: null, TTFB: null },
      samples: { LCP: 0, INP: 0, CLS: 0, FCP: 0, TTFB: 0 },
    });
    expect(s.pagesCapped).toBe(false);
  });

  it("agrège par métrique, appareil et jour (moyenne pondérée), ignore les jours hors période", () => {
    const dayCells: DayDeviceCell[] = [
      { day: "2026-12-04", device: "mobile", metric: "LCP", ...agg(30, 2000) },
      { day: "2026-12-05", device: "mobile", metric: "LCP", ...agg(10, 3000, 6, 4, 0) },
      { day: "2026-12-05", device: "desktop", metric: "LCP", ...agg(10, 1000) },
      { day: "2026-12-05", device: "desktop", metric: "CLS", ...agg(10, 0.05) },
      { day: "2026-11-01", device: "desktop", metric: "LCP", ...agg(1000, 9000, 0, 0, 1000) },
    ];
    const s = buildVitalsSummary({ periodDays: 7, ...vitalsPeriodRange("2026-12-05", 7), dayCells, pageCells: [], pagesCapped: false });
    const lcp = s.metrics.find((m) => m.metric === "LCP")!;
    expect(lcp.samples).toBe(50);
    expect(lcp.p75).toBe((30 * 2000 + 10 * 3000 + 10 * 1000) / 50);
    expect(lcp.good).toBe(46);
    expect(lcp.needsImprovement).toBe(4);
    expect(lcp.goodShare).toBeCloseTo(0.92);
    expect(lcp.rating).toBe("good");
    const mobile = s.devices.find((d) => d.device === "mobile")!.metrics.find((m) => m.metric === "LCP")!;
    expect(mobile.samples).toBe(40);
    expect(mobile.p75).toBe(2250);
    const tablet = s.devices.find((d) => d.device === "tablet")!;
    expect(tablet.metrics.every((m) => m.p75 === null)).toBe(true);
    const day5 = s.trend.find((t) => t.day === "2026-12-05")!;
    expect(day5.samples.LCP).toBe(20);
    expect(day5.p75.LCP).toBe(2000);
    expect(day5.p75.CLS).toBe(0.05);
    expect(s.trend.find((t) => t.day === "2026-12-01")!.p75.LCP).toBeNull();
    expect(s.hasData).toBe(true);
  });

  it("pages : triées par mesures décroissantes puis par chemin, bornées, ligne « autres pages » repérée", () => {
    const pageCells: PageCell[] = [
      { path: "/b", metric: "LCP", ...agg(5, 1000) },
      { path: "/a", metric: "LCP", ...agg(5, 1000) },
      { path: "/a", metric: "INP", ...agg(5, 100) },
      { path: OTHER_PAGES_PATH, metric: "LCP", ...agg(50, 1500) },
      { path: "/c", metric: "LCP", ...agg(1, 1000) },
    ];
    const s = buildVitalsSummary({ periodDays: 28, ...vitalsPeriodRange("2026-12-05", 28), dayCells: [], pageCells, pagesCapped: true, topPages: 3 });
    expect(s.pages.map((p) => [p.path, p.samples, p.isOther])).toEqual([
      [OTHER_PAGES_PATH, 50, true],
      ["/a", 10, false],
      ["/b", 5, false],
    ]);
    expect(s.pages[1].metrics.find((m) => m.metric === "INP")!.p75).toBe(100);
    expect(s.pagesCapped).toBe(true);
  });
});
