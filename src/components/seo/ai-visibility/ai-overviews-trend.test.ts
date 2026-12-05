import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { OverviewWeekPoint } from "@/lib/seo/ai-visibility/ai-overviews-logic";
import { AiOverviewsTrend } from "./ai-overviews-trend";
import { weeksToSeries } from "./ai-overviews-panel-logic";

const week = (weekStart: string, withOverview: number, siteCited: number): OverviewWeekPoint => ({ weekStart, keywords: 8, withOverview, siteCited });
const weeks = [week("2026-11-02", 3, 1), week("2026-11-09", 4, 2), week("2026-11-16", 5, 2)];

describe("Courbe des aperçus IA : pas hebdomadaire", () => {
  it("affiche « par semaine » et jamais « par jour »", () => {
    const h = renderToStaticMarkup(createElement(AiOverviewsTrend, { series: weeksToSeries(weeks), weeks: weeks.length }));
    expect(h).toContain("Évolution par semaine");
    expect(h).toContain("par semaine");
    expect(h).not.toContain("par jour");
  });
  it("une seule semaine : message à la place de la courbe", () => {
    const h = renderToStaticMarkup(createElement(AiOverviewsTrend, { series: weeksToSeries(weeks.slice(0, 1)), weeks: 1 }));
    expect(h).toContain("Une seule semaine relevée");
    expect(h).not.toContain("par semaine");
  });
});
