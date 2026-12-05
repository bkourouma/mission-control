import { describe, expect, it } from "vitest";
import { forecastSummary, lastObserved, type ForecastOk } from "./logic";

const data: ForecastOk = {
  state: "ok",
  history: [{ weekStart: "2026-01-05", clicks: 300 }],
  forecast: [{ weekStart: "2026-04-06", value: 340, low: 250, high: 430 }],
  weeksOfHistory: 1,
  method: "holt-amorti",
  generatedAt: "2026-01-20T00:00:00.000Z",
};

describe("résumé de la prévision", () => {
  it("formule la fourchette en français", () => {
    const s = forecastSummary(data).replace(/\s/g, " ");
    expect(s).toBe("Dans 1 semaine : environ 340 clics par semaine (entre 250 et 430).");
    expect(lastObserved(data)).toBe(300);
  });
});
