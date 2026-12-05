import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ForecastChart } from "./forecast-chart";
import type { ForecastOk } from "./logic";

const data: ForecastOk = {
  state: "ok",
  history: [
    { weekStart: "2026-01-05", clicks: 300 },
    { weekStart: "2026-01-12", clicks: 320 },
  ],
  forecast: [{ weekStart: "2026-01-19", value: 340, low: 250, high: 430 }],
  weeksOfHistory: 2,
  method: "holt-amorti",
  generatedAt: "2026-01-20T00:00:00.000Z",
};

describe("courbe de prévision", () => {
  it("le graphique focalisable n'est pas une image : groupe nommé, décrit comme graphique", () => {
    const h = renderToStaticMarkup(createElement(ForecastChart, { data, summary: "Dans 1 semaine : environ 340 clics." }));
    expect(h).toContain('role="group"');
    expect(h).toContain('aria-roledescription="graphique"');
    expect(h).toContain('tabindex="0"');
    expect(h).not.toContain('role="img"');
    expect(h).toContain("Clics hebdomadaires observés et estimés.");
  });
});
