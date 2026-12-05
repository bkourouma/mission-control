import { describe, expect, it } from "vitest";
import { buildHistorySeries, type HistoryRow } from "@/lib/seo/competitors-history-logic";
import { firstReadingText, HISTORY_METRICS, latestValue, metricPoints, metricSeries, metricSummary, monthStart } from "./history-logic";

const NONE = { organicTraffic: null, keywordsCount: null, top3: null, top10: null, authority: null, referringDomains: null };
const row = (month: string, over: Partial<HistoryRow> = {}): HistoryRow => ({ ...NONE, domain: "rival.com", month, ...over });
const history = (rows: HistoryRow[]) => buildHistorySeries(rows, "site.com", ["rival.com"])[1];
const [traffic, , , domains] = HISTORY_METRICS;

describe("history-logic", () => {
  it("monthStart donne une date complète", () => {
    expect(monthStart("2026-10")).toBe("2026-10-01");
  });

  it("metricPoints écarte les mois sans valeur, garde les vrais zéros", () => {
    const h = history([row("2026-08", { organicTraffic: 0 }), row("2026-09"), row("2026-10", { organicTraffic: 40 })]);
    expect(metricPoints(h.points, "organicTraffic")).toEqual([
      { month: "2026-08", value: 0 },
      { month: "2026-10", value: 40 },
    ]);
  });

  it("metricSeries : pas de courbe sous deux valeurs", () => {
    expect(metricSeries(history([row("2026-10", { organicTraffic: 40 })]), traffic)).toEqual([]);
    expect(metricSeries(history([row("2026-09", { organicTraffic: 30 }), row("2026-10", { organicTraffic: 40 })]), traffic)).toEqual([
      { id: "organicTraffic", label: "Trafic estimé", points: [{ date: "2026-09-01", value: 30 }, { date: "2026-10-01", value: 40 }] },
    ]);
  });

  it("latestValue prend le dernier mois renseigné", () => {
    const h = history([row("2026-09", { referringDomains: 5 }), row("2026-10")]);
    expect(latestValue(h, "referringDomains")).toEqual({ month: "2026-09", value: 5 });
    expect(latestValue(h, "organicTraffic")).toBeNull();
  });

  it("metricSummary décrit le sens du changement", () => {
    const up = history([row("2026-09", { organicTraffic: 30 }), row("2026-10", { organicTraffic: 40 })]);
    expect(metricSummary(up, traffic)).toContain("en hausse");
    expect(metricSummary(up, traffic)).toContain("septembre 2026");
    expect(metricSummary(history([row("2026-10", { organicTraffic: 40 })]), traffic)).toContain("un seul mois relevé");
    expect(metricSummary(history([row("2026-10")]), domains)).toBe("Domaines référents : aucune valeur relevée.");
  });

  it("firstReadingText seulement pour un seul mois", () => {
    expect(firstReadingText(history([row("2026-10")]))).toBe("Premier relevé (octobre 2026) : les évolutions apparaîtront le mois prochain.");
    expect(firstReadingText(history([]))).toBeNull();
    expect(firstReadingText(history([row("2026-09"), row("2026-10")]))).toBeNull();
  });
});
