import { describe, expect, it } from "vitest";
import { ctrAt, ctrFromCurve, standardCurvePoints } from "@/lib/seo/rank-ctr";
import { buildCannibalizationView, buildLandscapeView, buildOverviewView, buildPagesView, ctrOfDataset, weeklyIndicators } from "@/lib/seo/rank-metrics";
import {
  computeIndicators,
  demandCoverageOf,
  estimatedTrafficOf,
  keywordWeights,
  monthlyDemandFromImpressions,
  moveOf,
  type Selected,
} from "@/lib/seo/rank-metrics-core";
import type { RankCtrCurve, RankDataset } from "@/lib/seo/rank-metrics-types";
import { shareOfVoicePct } from "@/lib/seo/rank-share-of-voice";
import { makeDataset } from "@/lib/seo/rank-test-helpers";

/** Courbe calibrée de test : la moitié du standard partout. */
const HALF: RankCtrCurve = { source: "calibrated", device: "all", sampleImpressions: 12_345, computedAt: "2026-10-20T03:00:00.000Z", points: standardCurvePoints().map((v) => v / 2) };
const STANDARD: RankCtrCurve = { source: "standard", device: null, sampleImpressions: 0, computedAt: null, points: standardCurvePoints() };

describe("trafic estimé : demande = volume, à défaut impressions Google", () => {
  it("monthlyDemandFromImpressions : 28 jours ramenés au mois (× 30,4 ÷ 28), arrondi", () => {
    expect(monthlyDemandFromImpressions(280)).toBe(304);
    expect(monthlyDemandFromImpressions(1)).toBe(1);
    expect(monthlyDemandFromImpressions(0)).toBe(0);
    expect(monthlyDemandFromImpressions(-5)).toBe(0);
    expect(monthlyDemandFromImpressions(Number.NaN)).toBe(0);
  });

  it("avec volume : volume × CTR ; les impressions sont ignorées", () => {
    expect(estimatedTrafficOf(1, 1000)).toBe(300);
    expect(estimatedTrafficOf(1, 1000, ctrAt, 50_000)).toBe(300);
    expect(estimatedTrafficOf(1, 0, ctrAt, 50_000)).toBe(0); // volume connu, nul : pas de repli
  });

  it("sans volume, avec impressions : impressions × CTR (plus jamais 0 quand la demande existe)", () => {
    expect(estimatedTrafficOf(2, null)).toBeNull();
    expect(estimatedTrafficOf(2, null, ctrAt, 400)).toBe(60);
    expect(computeIndicators([{ position: 2, volume: null, demand: 400 }]).estimatedTraffic).toBe(60);
  });

  it("sans aucune demande : null pour le mot-clé, 0 dans le total", () => {
    expect(estimatedTrafficOf(2, null, ctrAt, null)).toBeNull();
    expect(computeIndicators([{ position: 2, volume: null }]).estimatedTraffic).toBeNull();
  });

  it("la demande d'après les impressions ne change PAS les poids de visibilité (volume seul)", () => {
    const rows = [
      { position: 1, volume: 1000 },
      { position: 8, volume: null, demand: 90_000 },
    ];
    expect(keywordWeights(rows)).toEqual(keywordWeights(rows.map((r) => ({ position: r.position, volume: r.volume }))));
    const withDemand = computeIndicators(rows);
    const without = computeIndicators(rows.map((r) => ({ position: r.position, volume: r.volume })));
    expect(withDemand.visibilityPct).toBe(without.visibilityPct);
    expect(withDemand.estimatedTraffic).toBe(300 + Math.round(90_000 * ctrAt(8)));
    expect(without.estimatedTraffic).toBe(300);
  });

  it("origine de la demande : volume, impressions, aucune", () => {
    expect(demandCoverageOf([{ volume: 10 }, { volume: 0 }, { volume: null, demand: 5 }, { volume: null, demand: null }, { volume: null }])).toEqual({
      keywords: 5,
      withVolume: 2,
      fromImpressions: 1,
      withoutDemand: 2,
    });
  });

  it("impact d'un mouvement : demande × écart de CTR, impressions comprises", () => {
    const sel = {
      keyword: { id: "k", query: "k", tags: [], targetPage: null, locationCode: 2384, languageCode: "fr", source: "manual" },
      point: { keywordId: "k", weekStart: "2026-10-19", position: 1, url: null, features: [], ownFeatures: [] },
      previous: { keywordId: "k", weekStart: "2026-10-12", position: 2, url: null, features: [], ownFeatures: [] },
      volume: null,
      demand: 1000,
    } satisfies Selected;
    expect(moveOf(sel).trafficImpact).toBe(150);
    expect(moveOf({ ...sel, demand: null }).trafficImpact).toBeNull();
    expect(moveOf(sel, ctrFromCurve(HALF.points)).trafficImpact).toBe(75);
  });
});

describe("courbe fournie : visibilité, trafic et part de voix", () => {
  it("computeIndicators avec une courbe : visibilité et trafic suivent la courbe", () => {
    const rows = [{ position: 1, volume: 1000 }, { position: 3, volume: 1000 }];
    const std = computeIndicators(rows);
    const half = computeIndicators(rows, ctrFromCurve(HALF.points));
    expect(std.visibilityPct).toBe(20);
    expect(half.visibilityPct).toBe(10);
    expect(half.estimatedTraffic).toBe(200);
    expect(half.top3).toBe(std.top3);
  });

  it("shareOfVoicePct avec une courbe : appliquée au site et aux concurrents", () => {
    const rows = [{ position: 1, volume: 1000, competitorRanks: [3] }];
    expect(shareOfVoicePct(rows)).toBe(75); // 0,30 ÷ (0,30 + 0,10)
    const flat = () => 0.1;
    expect(shareOfVoicePct(rows, flat)).toBe(50);
    expect(shareOfVoicePct(rows, ctrFromCurve(HALF.points))).toBe(75); // même rapport quand la courbe est homothétique
  });
});

// ─────────────────────────────────────────────────────────────
// Vues
// ─────────────────────────────────────────────────────────────

const W1 = "2026-10-12";
const W2 = "2026-10-19";

function dataset(): RankDataset {
  return makeDataset({
    keywords: [
      { id: "avec", volume: 1000, target: "/a" },
      { id: "impr", volume: null, target: "/b" },
      { id: "rien" },
    ],
    points: [
      ["avec", W1, 3, "https://exemple.com/a"],
      ["impr", W1, 5, "https://exemple.com/b"],
      ["rien", W1, 4, "https://exemple.com/c"],
      ["avec", W2, 2, "https://exemple.com/a"],
      ["impr", W2, 1, "https://exemple.com/b"],
      ["rien", W2, 6, "https://exemple.com/c"],
    ],
    competitors: [{ domain: "rival.com", name: null }],
  });
}

const competitorRanks = [W1, W2].flatMap((weekStart) =>
  ["avec", "impr", "rien"].map((keywordId) => ({ keywordId, weekStart, ranks: { "rival.com": 4 }, hasResults: true })),
);

describe("vues : sans courbe ni impressions, mêmes chiffres qu'avant", () => {
  it("courbe standard explicite et demande vide = aucun changement des chiffres", () => {
    const ds = dataset();
    const before = buildLandscapeView(ds, competitorRanks);
    const after = buildLandscapeView({ ...ds, ctrCurve: STANDARD, demand: {} }, competitorRanks);
    expect(after.visibility).toEqual(before.visibility);
    expect(after.estimatedTraffic).toEqual(before.estimatedTraffic);
    expect(after.shareOfVoice).toEqual(before.shareOfVoice);
    expect(after.bestKeywords).toEqual(before.bestKeywords);
    expect(after.landingPages).toEqual(before.landingPages);
    expect(after.variations).toEqual(before.variations);
    expect(before.ctrCurve).toBeUndefined();
    expect(before.demandCoverage).toBeUndefined();
    expect(after.ctrCurve).toEqual({ source: "standard", device: null, sampleImpressions: 0, computedAt: null });
    expect(after.demandCoverage).toEqual({ keywords: 3, withVolume: 1, fromImpressions: 0, withoutDemand: 2 });
    expect(ctrOfDataset(ds)).toBe(ctrAt);
  });
});

describe("vues : trafic estimé d'après les impressions", () => {
  const ds = { ...dataset(), demand: { impr: 500 } };

  it("Paysage : le mot-clé sans volume compte avec ses impressions, et le dit", () => {
    const base = buildLandscapeView(dataset());
    const view = buildLandscapeView(ds);
    expect(base.estimatedTraffic.value).toBe(Math.round(1000 * ctrAt(2)));
    expect(view.estimatedTraffic.value).toBe(Math.round(1000 * ctrAt(2) + 500 * ctrAt(1)));
    expect(view.visibility.value).toBe(base.visibility.value); // poids inchangés
    const impr = view.bestKeywords.find((k) => k.keywordId === "impr");
    expect(impr).toMatchObject({ estimatedTraffic: 150, volume: null, impressionDemand: 500 });
    expect(view.bestKeywords.find((k) => k.keywordId === "avec")?.impressionDemand).toBeUndefined();
    expect(view.bestKeywords.find((k) => k.keywordId === "rien")).toMatchObject({ estimatedTraffic: null });
    expect(view.demandCoverage).toEqual({ keywords: 3, withVolume: 1, fromImpressions: 1, withoutDemand: 1 });
    // Mouvement « impr » : 5 → 1, impact = 500 × (0,30 − 0,05).
    expect(view.topGains.find((m) => m.keywordId === "impr")?.trafficImpact).toBe(125);
    expect(view.landingPages.find((p) => p.url.endsWith("/b"))?.estimatedTraffic).toBe(150);
  });

  it("courbes hebdomadaires, vue d'ensemble, pages et cannibalisation utilisent la même demande", () => {
    const weekly = weeklyIndicators(ds);
    expect(weekly.at(-1)?.estimatedTraffic).toBe(150 + 150);
    const overview = buildOverviewView(ds, new Map(), { proposals: [] });
    expect(overview.rows.find((r) => r.keywordId === "impr")).toMatchObject({ estimatedTraffic: 150, impressionDemand: 500 });
    expect(overview.rows.find((r) => r.keywordId === "rien")).toMatchObject({ estimatedTraffic: null });
    expect(overview.rows.find((r) => r.keywordId === "rien")?.impressionDemand).toBeUndefined();
    expect(overview.demandCoverage).toEqual({ keywords: 3, withVolume: 1, fromImpressions: 1, withoutDemand: 1 });
    const pages = buildPagesView(ds);
    expect(pages.pages.find((p) => p.url.endsWith("/b"))).toMatchObject({ estimatedTraffic: 150 });
    expect(pages.pages.find((p) => p.url.endsWith("/b"))?.keywords[0]).toMatchObject({ impressionDemand: 500, estimatedTraffic: 150 });
    expect(buildCannibalizationView(ds).cannibalized).toEqual([]);
  });
});

describe("vues : courbe calibrée fournie", () => {
  it("visibilité, trafic et part de voix suivent la courbe ; l'information est exposée", () => {
    const base = buildLandscapeView(dataset(), competitorRanks);
    const view = buildLandscapeView({ ...dataset(), ctrCurve: HALF }, competitorRanks);
    expect(view.ctrCurve).toEqual({ source: "calibrated", device: "all", sampleImpressions: 12_345, computedAt: "2026-10-20T03:00:00.000Z" });
    expect(view.visibility.value).toBeCloseTo((base.visibility.value ?? 0) / 2, 0);
    expect(view.estimatedTraffic.value).toBe(Math.round(1000 * ctrAt(2) / 2));
    // La part de voix est un rapport : une courbe homothétique la laisse inchangée.
    expect(view.shareOfVoice?.value).toBe(base.shareOfVoice?.value);
    const overview = buildOverviewView({ ...dataset(), ctrCurve: HALF }, new Map(), { proposals: [] }, competitorRanks);
    expect(overview.ctrCurve?.source).toBe("calibrated");
    expect(overview.series.at(-1)?.visibilityPct).toBe(view.visibility.value);
  });
});
