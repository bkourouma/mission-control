import { describe, expect, it } from "vitest";
import { buildHistorySeries, hasTrend, mergeMetrics, monthLabel, monthOf, sameMetrics, snapshotFromDomainView, type HistoryRow, type SnapshotMetrics } from "./competitors-history-logic";
import type { DomainViewData } from "./competitors-types";

const view = (over: Partial<DomainViewData> = {}): DomainViewData => ({
  domain: "rival.com",
  organicKeywords: 120,
  estimatedTraffic: 3456.7,
  trafficValueUsd: 900,
  buckets: [
    { id: "top3", label: "Top 3", count: 8 },
    { id: "4-10", label: "4 à 10", count: 22 },
    { id: "11-20", label: "11 à 20", count: 30 },
    { id: "21-50", label: "21 à 50", count: 40 },
    { id: "51-100", label: "51 à 100", count: 20 },
  ],
  intents: [],
  analyzedKeywords: 100,
  keywordTotal: 120,
  topPages: [],
  topKeywords: [],
  ...over,
});

const NONE: SnapshotMetrics = { organicTraffic: null, keywordsCount: null, top3: null, top10: null, authority: null, referringDomains: null };

describe("monthOf", () => {
  it("prend le mois UTC de la date de collecte, pas celui du jour", () => {
    expect(monthOf("2026-09-30T23:59:59Z")).toBe("2026-09");
    expect(monthOf(new Date("2026-10-01T00:00:00Z"))).toBe("2026-10");
  });
  it("null pour une date absente ou illisible", () => {
    expect(monthOf(null)).toBeNull();
    expect(monthOf("pas une date")).toBeNull();
  });
});

describe("monthLabel", () => {
  it("met le mois en lettres", () => {
    expect(monthLabel("2026-02")).toBe("février 2026");
    expect(monthLabel("bizarre")).toBe("bizarre");
  });
});

describe("snapshotFromDomainView", () => {
  it("calcule trafic, mots-clés, top 3 et top 10 (tranches 1-3 + 4-10)", () => {
    expect(snapshotFromDomainView(view(), "2026-09-15T10:00:00Z")).toEqual({
      month: "2026-09",
      organicTraffic: 3456.7,
      keywordsCount: 120,
      top3: 8,
      top10: 30,
      authority: null,
      referringDomains: null,
    });
  });
  it("reprend autorité (rang / 10) et domaines référents du résumé Backlinks", () => {
    const s = snapshotFromDomainView(view(), "2026-09-15T10:00:00Z", { rank: 456, referringDomains: 77 });
    expect(s).toMatchObject({ authority: 46, referringDomains: 77 });
  });
  it("n'invente rien : inconnu = null, jamais 0", () => {
    const s = snapshotFromDomainView(view({ organicKeywords: null, estimatedTraffic: null, buckets: [] }), "2026-09-15T10:00:00Z", { rank: null, referringDomains: null });
    expect(s).toEqual({ month: "2026-09", ...NONE });
  });
  it("top 10 inconnu si une des deux tranches manque (pas de somme partielle)", () => {
    const s = snapshotFromDomainView(view({ buckets: [{ id: "top3", label: "Top 3", count: 5 }] }), "2026-09-15T10:00:00Z");
    expect(s).toMatchObject({ top3: 5, top10: null });
  });
  it("garde les vrais zéros", () => {
    const s = snapshotFromDomainView(view({ organicKeywords: 0, estimatedTraffic: 0 }), "2026-09-15T10:00:00Z");
    expect(s).toMatchObject({ organicTraffic: 0, keywordsCount: 0 });
  });
  it("null si la date de collecte est illisible", () => {
    expect(snapshotFromDomainView(view(), null)).toBeNull();
  });
});

describe("mergeMetrics", () => {
  const known: SnapshotMetrics = { organicTraffic: 100, keywordsCount: 10, top3: 1, top10: 4, authority: 30, referringDomains: 50 };
  it("une valeur nouvelle null n'écrase pas une valeur connue", () => {
    const merged = mergeMetrics(known, { ...NONE, organicTraffic: 120, authority: null });
    expect(merged).toEqual({ ...known, organicTraffic: 120 });
  });
  it("complète un champ jusque-là inconnu", () => {
    expect(mergeMetrics({ ...known, authority: null }, { ...NONE, authority: 33 }).authority).toBe(33);
  });
  it("sans valeur existante, prend la nouvelle", () => {
    expect(mergeMetrics(null, known)).toEqual(known);
  });
  it("sameMetrics détecte l'absence de changement", () => {
    expect(sameMetrics(known, mergeMetrics(known, NONE))).toBe(true);
    expect(sameMetrics(known, { ...known, top3: 2 })).toBe(false);
    expect(sameMetrics(null, known)).toBe(false);
  });
});

describe("buildHistorySeries", () => {
  const row = (domain: string, month: string, organicTraffic: number | null): HistoryRow => ({ ...NONE, domain, month, organicTraffic });
  it("site d'abord, points triés par mois, hasTrend dès deux mois", () => {
    const rows = [row("rival.com", "2026-10", 5), row("site.com", "2026-09", 1), row("rival.com", "2026-08", 3), row("site.com", "2026-10", 2)];
    const series = buildHistorySeries(rows, "site.com", ["rival.com", "vide.com"]);
    expect(series.map((s) => s.domain)).toEqual(["site.com", "rival.com", "vide.com"]);
    expect(series[0]).toMatchObject({ isSite: true, hasTrend: true });
    expect(series[1].points.map((p) => p.month)).toEqual(["2026-08", "2026-10"]);
    expect(series[1].isSite).toBe(false);
  });
  it("un seul mois ou aucun : pas de tendance", () => {
    const series = buildHistorySeries([row("rival.com", "2026-10", 5)], "site.com", ["rival.com"]);
    expect(series[0]).toMatchObject({ points: [], hasTrend: false });
    expect(series[1]).toMatchObject({ hasTrend: false });
    expect(series[1].points).toHaveLength(1);
  });
  it("ignore les mois illisibles et les domaines inconnus ; le doublon garde la dernière ligne", () => {
    const rows = [row("rival.com", "2026-13", 1), row("autre.com", "2026-10", 1), row("rival.com", "2026-10", 7), row("rival.com", "2026-10", 8)];
    const series = buildHistorySeries(rows, "site.com", ["rival.com", "rival.com"]);
    expect(series).toHaveLength(2);
    expect(series[1].points).toEqual([{ ...NONE, month: "2026-10", organicTraffic: 8 }]);
  });
  it("hasTrend", () => {
    expect(hasTrend([])).toBe(false);
    expect(hasTrend([1])).toBe(false);
    expect(hasTrend([1, 2])).toBe(true);
  });
});
