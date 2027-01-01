import { describe, expect, it } from "vitest";
import { buildLandscapeView } from "@/lib/seo/rank-metrics";
import { buildVisibilityImpact } from "@/lib/seo/rank-visibility-impact";
import { makeDataset, type TestKeyword, type TestPoint } from "@/lib/seo/rank-test-helpers";

// Période par défaut des jeux de test : 28 j au 2026-10-21 (lundis 09-28, 10-05, 10-12, 10-19) ; précédente : 08-31 à 09-21.
const KEYWORDS: TestKeyword[] = [
  { id: "a", volume: 1000 },
  { id: "b", volume: 600 },
  { id: "c", volume: null },
  { id: "d", volume: 200 },
  { id: "e", volume: 400 },
];
const POINTS: TestPoint[] = [
  // Période précédente : a 2, b 5, c 4, d 7 ; e non relevé.
  ["a", "2026-09-14", 2, "https://x.test/a"],
  ["b", "2026-09-14", 5, "https://x.test/b"],
  ["c", "2026-09-14", 4, "https://x.test/c"],
  ["d", "2026-09-14", 7, "https://x.test/d"],
  // Période courante : a chute à 9, b stable, c sort du top 100, d stable, e nouveau.
  ["a", "2026-10-19", 9, "https://x.test/a"],
  ["b", "2026-10-19", 5, "https://x.test/b"],
  ["c", "2026-10-19", null],
  ["d", "2026-10-19", 7, "https://x.test/d"],
  ["e", "2026-10-19", 3, "https://x.test/e"],
];

describe("buildVisibilityImpact : mêmes chiffres que la vue Paysage", () => {
  const ds = makeDataset({ keywords: KEYWORDS, points: POINTS });
  const vue = buildLandscapeView(ds);
  const impact = buildVisibilityImpact(ds);

  it("valeur actuelle, précédente et variation = celles de la carte Visibilité", () => {
    expect(vue.visibility.value).not.toBeNull();
    expect(vue.visibility.previous).not.toBeNull();
    expect(impact.value).toBe(vue.visibility.value);
    expect(impact.previous).toBe(vue.visibility.previous);
    expect(impact.variationPoints).toBe(Math.round(((vue.visibility.value as number) - (vue.visibility.previous as number)) * 10) / 10);
    expect(impact.checkedKeywords).toBe(vue.checkedKeywords);
    expect(impact.week).toBe(vue.week);
  });

  it("la somme des contributions donne la visibilité et la somme des variations sa variation", () => {
    const now = impact.rows.reduce((s, r) => s + r.contributionPoints, 0);
    const before = impact.rows.reduce((s, r) => s + r.previousContributionPoints, 0);
    const delta = impact.rows.reduce((s, r) => s + r.variationPoints, 0);
    expect(now).toBeCloseTo(impact.value as number, 0);
    expect(Math.abs(now - (impact.value as number))).toBeLessThan(0.1);
    expect(Math.abs(before - (impact.previous as number))).toBeLessThan(0.1);
    expect(Math.abs(delta - (impact.variationPoints as number))).toBeLessThan(0.2);
  });

  it("classe a (chute 2 → 9, gros volume) parmi les plus fortes baisses et marque e comme nouvellement relevé", () => {
    const parBaisse = [...impact.rows].sort((x, y) => x.variationPoints - y.variationPoints);
    expect(parBaisse[0]?.keywordId).toBe("a");
    const a = impact.rows.find((r) => r.keywordId === "a");
    expect(a).toMatchObject({ position: 9, previousPosition: 2, volume: 1000, inBoth: true });
    expect(a?.ctr).toBeCloseTo(0.02, 5);
    expect(a?.previousCtr).toBeCloseTo(0.15, 5);
    const e = impact.rows.find((r) => r.keywordId === "e");
    expect(e).toMatchObject({ inBoth: false, previousPosition: null, previousContributionPoints: 0 });
    expect(e?.variationPoints).toBeGreaterThan(0);
  });

  it("un mot-clé sans volume a un poids estimé (médiane) et il est signalé", () => {
    const c = impact.rows.find((r) => r.keywordId === "c");
    expect(c?.volume).toBeNull();
    expect(c?.weightEstimated).toBe(true);
    expect(c?.weight).toBeGreaterThan(0);
    expect(impact.keywordsWithoutVolume).toBe(1);
  });

  it("jeu vide : aucune valeur, aucune ligne", () => {
    const vide = buildVisibilityImpact(makeDataset({ keywords: [], points: [] }));
    expect(vide).toMatchObject({ value: null, previous: null, variationPoints: null, rows: [] });
  });
});

describe("buildVisibilityImpact : mot-clé non mesuré", () => {
  const ds = makeDataset({ keywords: KEYWORDS, points: POINTS });
  // « c » : sans rang sur une page lue en partie, aux deux périodes pour « c » maintenant et « d » avant.
  const tronque = {
    ...ds,
    points: ds.points.map((p) =>
      (p.keywordId === "c" && p.weekStart === "2026-10-19") || (p.keywordId === "d" && p.weekStart === "2026-09-14")
        ? { ...p, position: null, measure: "unknown" as const, depthRead: 18 }
        : p,
    ),
  };
  const vue = buildLandscapeView(tronque);
  const impact = buildVisibilityImpact(tronque);

  it("mêmes valeurs que Paysage, nombre exclu donné", () => {
    expect(impact.value).toBe(vue.visibility.value);
    expect(impact.previous).toBe(vue.visibility.previous);
    expect(impact).toMatchObject({ excludedKeywords: 1, previousExcludedKeywords: 1, checkedKeywords: 4, previousCheckedKeywords: 3 });
    expect(impact.rows.find((r) => r.keywordId === "c")).toMatchObject({ weight: null, contributionPoints: 0, inBoth: false });
  });

  it("rien d'exclu sur les données d'avant", () => {
    expect(buildVisibilityImpact(ds)).toMatchObject({ excludedKeywords: 0, previousExcludedKeywords: 0 });
  });
});
