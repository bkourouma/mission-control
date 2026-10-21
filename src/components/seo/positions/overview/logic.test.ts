import { describe, expect, it } from "vitest";
import { OVERVIEW_INDICATORS, type OverviewRow, type WeeklyIndicators } from "@/lib/seo/rank-metrics-types";
import { availableIndicators, competitorPosition, effectiveIndicator, featuresText, filteredCountLabel, formatIndicator, hasEnoughWeeks, indicatorSeries, intentLabel, positionCsv, tagsText, trackedCountLabel } from "./logic";

const week = (w: string, over: Partial<WeeklyIndicators> = {}): WeeklyIndicators => ({
  week: w,
  checked: 10,
  visibilityPct: 12.5,
  estimatedTraffic: 300,
  averagePosition: 14.2,
  shareOfVoicePct: null,
  ranked: 8,
  top3: 2,
  top10: 5,
  ...over,
});

const row = (over: Partial<OverviewRow> = {}): OverviewRow => ({
  keywordId: "k",
  query: "q",
  tags: ["a", "b"],
  position: 3,
  checked: true,
  previousPosition: null,
  places: null,
  kind: null,
  competitorPositions: { "x.com": 4 },
  volume: null,
  difficulty: null,
  intent: "commercial",
  cpc: null,
  features: ["images", "video"],
  ownFeatures: [],
  url: null,
  targetPage: null,
  estimatedTraffic: null,
  week: null,
  ...over,
});

describe("indicatorSeries", () => {
  it("une série par indicateur, valeurs nulles omises", () => {
    const [s] = indicatorSeries("shareOfVoice", [week("2026-10-05"), week("2026-10-12", { shareOfVoicePct: 20 })], []);
    expect(s.points).toEqual([{ date: "2026-10-12", value: 20 }]);
    expect(s.previous).toBeUndefined();
  });
  it("période précédente en pointillé quand elle existe", () => {
    const [s] = indicatorSeries("top3", [week("2026-10-05"), week("2026-10-12")], [week("2026-09-28", { top3: 1 })]);
    expect(s.points.map((p) => p.value)).toEqual([2, 2]);
    expect(s.previous).toEqual([{ date: "2026-09-28", value: 1 }]);
  });
  it("hasEnoughWeeks : deux semaines minimum", () => {
    expect(hasEnoughWeeks([week("a")])).toBe(false);
    expect(hasEnoughWeeks([week("a"), week("b")])).toBe(true);
  });
});

describe("formatIndicator", () => {
  it("formate selon l'unité", () => {
    expect(formatIndicator("visibility", 12.5).replace(/ /g, " ")).toBe("12,5 %");
    expect(formatIndicator("position", 7.44)).toBe("7,4");
    expect(formatIndicator("traffic", 1234).replace(/[  ]/g, " ")).toBe("1 234");
    expect(formatIndicator("top3", null)).toBe("—");
  });
});

describe("valeurs du tableau", () => {
  it("positionCsv", () => {
    expect(positionCsv(row())).toBe(3);
    expect(positionCsv(row({ position: null }))).toBe(">100");
    expect(positionCsv(row({ checked: false, position: null }))).toBe("pas relevé");
  });
  it("libellés d'export", () => {
    expect(intentLabel(row())).toBe("Commerciale");
    expect(intentLabel(row({ intent: null }))).toBeNull();
    expect(featuresText(row())).toBe("Images, Vidéos");
    expect(tagsText(row())).toBe("a, b");
  });
  it("concurrent absent = null", () => {
    expect(competitorPosition(row(), "x.com")).toBe(4);
    expect(competitorPosition(row(), "y.com")).toBeNull();
  });
  it("compteurs", () => {
    expect(trackedCountLabel(12)).toBe("12 / 500 mots-clés suivis");
    expect(filteredCountLabel(1, 5)).toBe("1 mot-clé sur 5");
    expect(filteredCountLabel(3, 5)).toBe("3 mots-clés sur 5");
  });
});

describe("part de voix : disponibilité de l'indicateur", () => {
  it("sans concurrent suivi, la part de voix est retirée de la liste de choix", () => {
    expect(availableIndicators(OVERVIEW_INDICATORS, false)).not.toContain("shareOfVoice");
    expect(availableIndicators(OVERVIEW_INDICATORS, false)).toHaveLength(OVERVIEW_INDICATORS.length - 1);
    expect(availableIndicators(OVERVIEW_INDICATORS, true)).toEqual([...OVERVIEW_INDICATORS]);
  });
  it("un emplacement sur « Part de voix » retombe sur la visibilité quand elle est masquée", () => {
    expect(effectiveIndicator("shareOfVoice", false)).toBe("visibility");
    expect(effectiveIndicator("shareOfVoice", true)).toBe("shareOfVoice");
    expect(effectiveIndicator("top3", false)).toBe("top3");
  });
  it("le libellé d'aide dit que c'est une estimation entre le site et ses concurrents suivis", async () => {
    const { INDICATOR_DEFS } = await import("./logic");
    expect(INDICATOR_DEFS.shareOfVoice.hint).toMatch(/concurrents suivis/);
    expect(INDICATOR_DEFS.shareOfVoice.hint).toMatch(/estimation/);
    expect(INDICATOR_DEFS.shareOfVoice.hint).not.toMatch(/toute la page de résultats/);
  });
});
