import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TrendChart } from "./trend-chart";

const series = [{ id: "a", label: "Position", points: [{ date: "2026-09-07", value: 10 }, { date: "2026-09-14", value: 8 }] }];
const markers = [{ date: "2026-09-18", label: "Page réécrite" }]; // 4 jours après le dernier point

describe("TrendChart : rattachement des repères", () => {
  it("sans markerSnapDays, un repère après le dernier point est ignoré", () => {
    expect(renderToStaticMarkup(createElement(TrendChart, { series, markers }))).not.toContain("Page réécrite");
  });
  it("avec markerSnapDays=6, il est rattaché au dernier point", () => {
    expect(renderToStaticMarkup(createElement(TrendChart, { series, markers, markerSnapDays: 6 }))).toContain("Page réécrite");
  });
});

describe("TrendChart : pas des points", () => {
  it("« par jour » par défaut, « par mois » sur demande", () => {
    expect(renderToStaticMarkup(createElement(TrendChart, { series }))).toContain("Position par jour");
    const monthly = renderToStaticMarkup(createElement(TrendChart, { series, stepLabel: "par mois" }));
    expect(monthly).toContain("Position par mois");
    expect(monthly).not.toContain("par jour");
  });
});
