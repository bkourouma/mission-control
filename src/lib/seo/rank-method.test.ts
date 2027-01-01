import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RankMethodBreakNotice } from "@/components/seo/positions/method-break-notice";
import { placeMarkers } from "@/components/seo/ui/chart-math";
import { landscapeStraddlesRankBreak, overviewStraddlesRankBreak, RANK_METHOD_MARKERS, straddlesRankBreak } from "./rank-method";

const weeks = (...w: string[]) => w.map((week) => ({ week }));

describe("rupture de méthode des positions", () => {
  it("le repère tombe sur le relevé du 28/12, pas sur celui du 21/12", () => {
    const placed = placeMarkers(["2026-12-14", "2026-12-21", "2026-12-28", "2027-01-04"], RANK_METHOD_MARKERS, { snapWindowDays: 6 });
    expect(placed.map((p) => p.date)).toEqual(["2026-12-28"]);
    expect(placed[0].labels[0]).toContain("21/12 et d'avant");
  });
  it("comparaison à cheval : avant le 28/12 et à partir du 28/12", () => {
    expect(straddlesRankBreak("2026-12-21", "2026-12-28")).toBe(true);
    expect(straddlesRankBreak("2026-12-14", "2026-12-21")).toBe(false);
    expect(straddlesRankBreak("2026-12-28", "2027-01-04")).toBe(false);
    expect(straddlesRankBreak(null, "2027-01-04")).toBe(false);
  });
  it("vue d'ensemble : tableau ou courbes comparées, puis disparition", () => {
    const row = { week: "2026-12-28", previousWeek: "2026-12-21" };
    expect(overviewStraddlesRankBreak({ rows: [row], series: [], previousSeries: [] }, false)).toBe(true);
    const curves = { rows: [], series: weeks("2026-12-28"), previousSeries: weeks("2026-12-07") };
    expect(overviewStraddlesRankBreak(curves, true)).toBe(true);
    expect(overviewStraddlesRankBreak(curves, false)).toBe(false);
    const later = { rows: [{ week: "2027-01-04", previousWeek: "2026-12-28" }], series: weeks("2027-02-01"), previousSeries: weeks("2026-12-28") };
    expect(overviewStraddlesRankBreak(later, true)).toBe(false);
  });
  it("paysage : mouvements, variations ou période précédente", () => {
    const base = { week: "2027-01-04", previousPeriodEnd: null, topGains: [], topLosses: [], variations: [] };
    expect(landscapeStraddlesRankBreak(base)).toBe(false);
    expect(landscapeStraddlesRankBreak({ ...base, variations: [{ referenceWeek: "2026-12-07" }] })).toBe(true);
    expect(landscapeStraddlesRankBreak({ ...base, previousPeriodEnd: "2026-12-06" })).toBe(true);
    expect(landscapeStraddlesRankBreak({ ...base, topLosses: [{ week: "2026-12-28", previousWeek: "2026-12-21" }] })).toBe(true);
  });
  it("l'avertissement ne s'affiche que si demandé", () => {
    expect(renderToStaticMarkup(createElement(RankMethodBreakNotice, { show: true }))).toContain("21/12 et d&#x27;avant");
    expect(renderToStaticMarkup(createElement(RankMethodBreakNotice, { show: false }))).toBe("");
  });
});
