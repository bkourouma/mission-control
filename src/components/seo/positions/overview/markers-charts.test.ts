import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { WeeklyIndicators } from "@/lib/seo/rank-metrics-types";
import { OverviewCharts } from "./overview-charts";

/** Deux semaines suffisent à afficher les courbes ; les champs d'indicateurs inutiles au rendu initial sont à null. */
function week(day: string, over: Partial<WeeklyIndicators> = {}): WeeklyIndicators {
  return { week: day, ...over } as WeeklyIndicators;
}
const series = [week("2026-09-07"), week("2026-09-14")];

describe("OverviewCharts avec repères", () => {
  it("accepte une liste de repères vide, absente ou non vide sans erreur", () => {
    const base = { series, previousSeries: [], compare: false };
    const markers = [{ date: "2026-09-14", label: "Page produit réécrite" }];
    expect(renderToStaticMarkup(createElement(OverviewCharts, base))).toContain("Évolution");
    expect(renderToStaticMarkup(createElement(OverviewCharts, { ...base, markers: [] }))).toContain("Évolution");
    expect(renderToStaticMarkup(createElement(OverviewCharts, { ...base, markers }))).toContain("Évolution");
  });
});
