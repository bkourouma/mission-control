import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { SnapshotSummary } from "@/lib/seo/backlinks/types";
import type { WeeklyIndicators } from "@/lib/seo/rank-metrics-types";
import { AuthorityChart } from "../backlinks/authority-chart";
import { OverviewCharts } from "../positions/overview/overview-charts";

const snap = (date: string, authority: number): SnapshotSummary =>
  ({ id: date, date, totalBacklinks: 10, referringDomains: 5, dofollow: 8, nofollow: 2, rank: authority * 10, authority, costUsd: 0 }) as SnapshotSummary;

const week = (w: string): WeeklyIndicators =>
  ({ week: w, checked: 10, visibilityPct: 12.5, estimatedTraffic: 300, averagePosition: 14.2, shareOfVoicePct: null, ranked: 8, top3: 2, top10: 5, top20: 6 }) as unknown as WeeklyIndicators;

describe("Pas des courbes : libellé du graphique", () => {
  it("autorité des liens : « par relevé »", () => {
    const h = renderToStaticMarkup(createElement(AuthorityChart, { siteId: "s", series: [snap("2026-10-01", 40), snap("2026-11-01", 44)], distributions: null }));
    expect(h).toContain("par relevé");
    expect(h).not.toContain("par jour");
  });
  it("vue d'ensemble des positions : « par semaine »", () => {
    const h = renderToStaticMarkup(
      createElement(OverviewCharts, { series: [week("2026-11-02"), week("2026-11-09"), week("2026-11-16")], previousSeries: [], compare: false }),
    );
    expect(h).toContain("par semaine");
    expect(h).not.toContain("par jour");
  });
});

describe("Vue d'ensemble : la dernière valeur est datée", () => {
  it("donne la semaine du dernier point tracé, jamais « dernière semaine » seule", () => {
    const h = renderToStaticMarkup(createElement(OverviewCharts, { series: [week("2026-10-05"), week("2026-10-12")], previousSeries: [], compare: false }));
    expect(h).toContain("semaine du 12 oct.");
    expect(h).not.toContain(">dernière semaine<");
  });
});
