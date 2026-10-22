import { describe, expect, it } from "vitest";
import { formatScore, hasEnoughScorePoints, SCORE_SERIES_LABEL, toScoreSeries } from "./score-trend-logic";
import type { ScorePointView } from "./types";

const pt = (date: string, score: number | null): ScorePointView => ({ auditId: date, date, score, errors: 0, warnings: 0, notices: 0 });

describe("toScoreSeries", () => {
  it("une série « Score de santé » triée par date", () => {
    const [s] = toScoreSeries([pt("2026-10-10T06:00:00.000Z", 70), pt("2026-10-03T06:00:00.000Z", 60)]);
    expect(s.label).toBe(SCORE_SERIES_LABEL);
    expect(s.points).toEqual([
      { date: "2026-10-03", value: 60 },
      { date: "2026-10-10", value: 70 },
    ]);
  });
  it("ignore les scores null et les dates invalides", () => {
    const [s] = toScoreSeries([pt("2026-10-03T06:00:00.000Z", null), pt("n'importe quoi", 50), pt("2026-10-10T06:00:00.000Z", 70)]);
    expect(s.points).toEqual([{ date: "2026-10-10", value: 70 }]);
  });
  it("même jour : le plus récent l'emporte", () => {
    const [s] = toScoreSeries([pt("2026-10-03T06:00:00.000Z", 60), pt("2026-10-03T18:00:00.000Z", 65)]);
    expect(s.points).toEqual([{ date: "2026-10-03", value: 65 }]);
  });
});

describe("hasEnoughScorePoints", () => {
  it("exige deux points exploitables", () => {
    expect(hasEnoughScorePoints([])).toBe(false);
    expect(hasEnoughScorePoints([pt("2026-10-03T06:00:00.000Z", 60)])).toBe(false);
    expect(hasEnoughScorePoints([pt("2026-10-03T06:00:00.000Z", 60), pt("2026-10-10T06:00:00.000Z", null)])).toBe(false);
    expect(hasEnoughScorePoints([pt("2026-10-03T06:00:00.000Z", 60), pt("2026-10-10T06:00:00.000Z", 70)])).toBe(true);
  });
});

describe("formatScore", () => {
  it("une décimale comme la jauge, entier sans décimale", () => {
    expect(formatScore(79.2)).toBe("79,2");
    expect(formatScore(99.9)).toBe("99,9");
    expect(formatScore(80)).toBe("80");
  });
});
