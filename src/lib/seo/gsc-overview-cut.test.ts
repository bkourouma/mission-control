import { describe, expect, it } from "vitest";
import { cutGscOverview } from "@/lib/seo/gsc-overview-cut";
import type { GscMetricKey, GscOverview, GscTrendSeries } from "@/lib/seo/gsc-queries-types";

const DAYS = ["2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13"];
const KEYS: GscMetricKey[] = ["clicks", "impressions", "ctr", "position"];

function series(id: GscMetricKey): GscTrendSeries {
  return {
    id,
    label: id,
    points: DAYS.map((date, i) => ({ date, value: i < 3 ? i + 1 : 0 })),
    previous: DAYS.map((date) => ({ date: date.replace("-11-", "-10-"), value: 5 })),
  };
}

const overview = {
  hasData: true,
  bounds: { earliest: "2026-01-01", latest: "2026-11-12" },
  scopeRestricted: true,
  totals: Object.fromEntries(KEYS.map((k) => [k, { current: 6, previous: 20, change: -0.7 }])),
  series: Object.fromEntries(KEYS.map((k) => [k, series(k)])),
} as unknown as GscOverview;

describe("cutGscOverview", () => {
  const cut = cutGscOverview(overview, "2026-11-12");

  it("retire les points après le dernier jour importé, jusqu'à ce jour inclus", () => {
    for (const k of KEYS) expect(cut.series[k].points.map((p) => p.date)).toEqual(["2026-11-10", "2026-11-11", "2026-11-12"]);
  });

  it("retire les séries de la période précédente", () => {
    for (const k of KEYS) expect(cut.series[k].previous).toBeUndefined();
  });

  it("retire les variations et garde les totaux courants", () => {
    for (const k of KEYS) expect(cut.totals[k]).toEqual({ current: 6, previous: null, change: null });
  });

  it("garde le reste de la vue et ne modifie pas l'original", () => {
    expect(cut.hasData).toBe(true);
    expect(cut.scopeRestricted).toBe(true);
    expect(cut.bounds).toEqual(overview.bounds);
    expect(overview.series.clicks.points).toHaveLength(4);
    expect(overview.series.clicks.previous).toHaveLength(4);
    expect(overview.totals.clicks.change).toBe(-0.7);
  });

  it("dernier jour après la fin de la série : rien n'est retiré côté courant", () => {
    expect(cutGscOverview(overview, "2026-12-31").series.clicks.points).toHaveLength(4);
  });
});
