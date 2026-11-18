import { describe, expect, it } from "vitest";
import { computeIndicators, computeVariation, buildIndex } from "@/lib/seo/rank-metrics-core";
import { buildLandscapeView, buildOverviewView, buildPagesView, buildSerpFeaturesView } from "@/lib/seo/rank-metrics";
import { rankedAverage } from "@/lib/seo/rank-metrics-average";
import type { RankDataset, RankPoint } from "@/lib/seo/rank-metrics-types";
import { makeDataset, type TestKeyword, type TestPoint } from "@/lib/seo/rank-test-helpers";

/**
 * Affichage honnête des positions : date réelle des relevés, relevés reportés / anciens, autre appareil, position moyenne des seuls
 * mots-clés classés. Jeux de données en mémoire (aucune base) : les dates réelles et l'autre appareil sont posés après coup.
 */

const AS_OF = "2026-10-21T12:00:00.000Z"; // mercredi ; dernière semaine : lundi 2026-10-19
const noon = (day: string) => `${day}T10:00:00.000Z`;

/** Pose `asOf`, la date réelle de chaque relevé (10 h le lundi de la semaine, sauf indication) et, si demandé, les relevés de l'autre appareil. */
function decorate(
  ds: RankDataset,
  options: { asOf?: string; checkedAt?: (p: RankPoint) => string | null; other?: TestPoint[] | null } = {},
): RankDataset {
  const stamp = (p: RankPoint): RankPoint => ({ ...p, checkedAt: options.checkedAt ? options.checkedAt(p) : noon(p.weekStart) });
  const out: RankDataset = { ...ds, asOf: options.asOf ?? AS_OF, points: ds.points.map(stamp) };
  if (options.other) {
    const otherDs = makeDataset({ keywords: ds.keywords.map((k) => ({ id: k.id })), points: options.other });
    out.otherDevice = { device: "desktop", points: otherDs.points.map((p) => ({ ...p, checkedAt: noon(p.weekStart) })) };
  } else if (options.other === null) {
    delete out.otherDevice;
  }
  return out;
}

const KEYWORDS: TestKeyword[] = [{ id: "a", volume: 1000, target: "/tarifs" }, { id: "b", volume: 600 }, { id: "c", volume: 100 }];
const POINTS: TestPoint[] = [
  ["a", "2026-10-12", 3, "https://exemple.com/tarifs"],
  ["b", "2026-10-12", 9, "https://exemple.com/b"],
  ["a", "2026-10-19", 2, "https://exemple.com/tarifs", ["featured_snippet"]],
  ["b", "2026-10-05", 12, "https://exemple.com/b"], // « b » n'est pas relevé la dernière semaine : relevé reporté
  ["c", "2026-10-19", null],
];

describe("date réelle et âge des relevés", () => {
  const ds = decorate(makeDataset({ keywords: KEYWORDS, points: POINTS }));

  it("Paysage : bornes de fraîcheur, appareil, asOf et âge des meilleurs mots-clés", () => {
    const v = buildLandscapeView(ds);
    expect(v.device).toBe("mobile");
    expect(v.asOf).toBe(AS_OF);
    expect(v.freshness).toEqual({
      newestCheckedAt: noon("2026-10-19"),
      oldestCheckedAt: noon("2026-10-12"),
      newestAgeDays: 2,
      oldestAgeDays: 9,
      checked: 3,
      carried: 1,
      stale: 1, // « b » : 9 jours
    });
    const a = v.bestKeywords.find((k) => k.keywordId === "a");
    expect(a).toMatchObject({ checkedAt: noon("2026-10-19"), ageDays: 2, carried: false });
  });

  it("Vue d'ensemble : checkedAt, ageDays, previousWeek par ligne", () => {
    const v = buildOverviewView(ds, new Map(), { proposals: [] });
    const row = (id: string) => v.rows.find((r) => r.keywordId === id)!;
    expect(row("a")).toMatchObject({ checkedAt: noon("2026-10-19"), ageDays: 2, stale: false, carried: false, previousWeek: "2026-10-12" });
    expect(v).toMatchObject({ device: "mobile", asOf: AS_OF });
    expect(v.freshness.checked).toBe(3);
  });

  it("Pages et Éléments SERP : checkedAt et ageDays", () => {
    const pages = buildPagesView(ds);
    expect(pages.targets.find((t) => t.keywordId === "a")).toMatchObject({ checkedAt: noon("2026-10-19"), ageDays: 2 });
    const serp = buildSerpFeaturesView(ds);
    expect(serp.matrix.find((m) => m.keywordId === "a")).toMatchObject({ checkedAt: noon("2026-10-19"), ageDays: 2 });
  });

  it("sans date réelle (relevé ancien système) : null, jamais une date inventée", () => {
    const v = buildOverviewView(decorate(makeDataset({ keywords: KEYWORDS, points: POINTS }), { checkedAt: () => null }), new Map(), { proposals: [] });
    const row = v.rows.find((r) => r.keywordId === "a")!;
    expect(row).toMatchObject({ checkedAt: null, ageDays: null, stale: false });
    expect(v.freshness).toMatchObject({ newestCheckedAt: null, oldestCheckedAt: null, stale: 0 });
  });
});

describe("relevé ancien (plus de 8 jours)", () => {
  it("marque stale ligne par ligne et dans ViewFreshness, à l'asOf du jeu de données", () => {
    const ds = decorate(makeDataset({ keywords: KEYWORDS, points: POINTS }), { asOf: "2026-11-05T12:00:00.000Z" });
    const o = buildOverviewView(ds, new Map(), { proposals: [] });
    expect(o.rows.filter((r) => r.checked).every((r) => r.stale)).toBe(true);
    expect(o.rows.find((r) => r.keywordId === "a")?.ageDays).toBe(17);
    expect(o.freshness).toMatchObject({ checked: 3, stale: 3, newestAgeDays: 17, oldestAgeDays: 24 });
    expect(buildLandscapeView(ds).freshness.stale).toBe(3);
  });

  it("8 jours exactement : pas ancien ; 9 jours : ancien", () => {
    const eight = decorate(makeDataset({ keywords: [{ id: "a" }], points: [["a", "2026-10-19", 4]] }), { asOf: "2026-10-27T10:00:00.000Z" });
    expect(buildOverviewView(eight, new Map(), { proposals: [] }).rows[0]).toMatchObject({ ageDays: 8, stale: false });
    const nine = decorate(makeDataset({ keywords: [{ id: "a" }], points: [["a", "2026-10-19", 4]] }), { asOf: "2026-10-28T10:00:00.000Z" });
    expect(buildOverviewView(nine, new Map(), { proposals: [] }).rows[0]).toMatchObject({ ageDays: 9, stale: true });
  });
});

describe("relevé reporté (carried)", () => {
  const ds = decorate(makeDataset({ keywords: KEYWORDS, points: POINTS }));

  it("le dernier point d'un mot-clé vient d'une semaine précédente : carried, avec sa vraie date", () => {
    const o = buildOverviewView(ds, new Map(), { proposals: [] });
    expect(o.rows.find((r) => r.keywordId === "b")).toMatchObject({ carried: true, week: "2026-10-12", checkedAt: noon("2026-10-12"), ageDays: 9, stale: true });
  });

  it("carried est vrai quand la semaine du relevé n'est pas la dernière de la période", () => {
    const only = decorate(
      makeDataset({ keywords: KEYWORDS, points: [["a", "2026-10-19", 2], ["b", "2026-10-12", 9], ["c", "2026-10-19", 5]] }),
    );
    const o = buildOverviewView(only, new Map(), { proposals: [] });
    expect(o.rows.find((r) => r.keywordId === "b")).toMatchObject({ carried: true, week: "2026-10-12", ageDays: 9 });
    expect(o.rows.find((r) => r.keywordId === "a")?.carried).toBe(false);
    const l = buildLandscapeView(only);
    expect(l.freshness.carried).toBe(1);
    expect(l.bestKeywords.find((k) => k.keywordId === "b")?.carried).toBe(true);
  });
});

describe("autre appareil", () => {
  it("dernier relevé de l'autre appareil dans la même fenêtre ; sans relevé : non relevé (jamais Hors top 100)", () => {
    const ds = decorate(makeDataset({ keywords: KEYWORDS, points: POINTS }), {
      other: [
        ["a", "2026-10-12", 6],
        ["a", "2026-10-19", 4],
        ["b", "2026-10-19", null], // relevé mais non classé sur desktop
        ["a", "2026-09-01", 50], // avant la période : ignoré pour « c »... et pas le plus récent pour « a »
        ["c", "2026-08-03", 8], // hors fenêtre : « c » est non relevé sur desktop
      ],
    });
    const o = buildOverviewView(ds, new Map(), { proposals: [] });
    const od = (id: string) => o.rows.find((r) => r.keywordId === id)!.otherDevice;
    expect(od("a")).toEqual({ device: "desktop", checked: true, position: 4, checkedAt: noon("2026-10-19") });
    expect(od("b")).toEqual({ device: "desktop", checked: true, position: null, checkedAt: noon("2026-10-19") });
    expect(od("c")).toEqual({ device: "desktop", checked: false, position: null, checkedAt: null });
    const l = buildLandscapeView(ds);
    expect(l.bestKeywords.find((k) => k.keywordId === "a")?.otherDevice).toMatchObject({ checked: true, position: 4 });
  });

  it("ligne non relevée sur l'appareil affiché mais relevée sur l'autre : otherDevice renseigné", () => {
    const ds = decorate(makeDataset({ keywords: [{ id: "a" }, { id: "z" }], points: [["a", "2026-10-19", 3]] }), { other: [["z", "2026-10-19", 7]] });
    const row = buildOverviewView(ds, new Map(), { proposals: [] }).rows.find((r) => r.keywordId === "z")!;
    expect(row).toMatchObject({ checked: false, checkedAt: null, ageDays: null, stale: false, carried: false, previousWeek: null });
    expect(row.otherDevice).toMatchObject({ device: "desktop", checked: true, position: 7 });
  });

  it("otherDevice absent du jeu de données : tout est « non relevé »", () => {
    const ds = decorate(makeDataset({ keywords: KEYWORDS, points: POINTS }), { other: null });
    const o = buildOverviewView(ds, new Map(), { proposals: [] });
    expect(o.rows.every((r) => r.otherDevice?.checked === false && r.otherDevice.position === null && r.otherDevice.device === "desktop")).toBe(true);
  });
});

describe("position moyenne : classés seuls", () => {
  // 3 classés (2, 8, 4) et 2 non classés : la moyenne ne compte jamais les non classés pour 100.
  const keywords: TestKeyword[] = ["a", "b", "c", "d", "e"].map((id) => ({ id, volume: 100 }));
  const ds = decorate(
    makeDataset({
      keywords,
      points: [
        ["a", "2026-10-12", 6], ["b", "2026-10-12", null], ["c", "2026-10-12", 10], ["d", "2026-10-12", null], ["e", "2026-10-12", 4],
        ["a", "2026-10-19", 2], ["b", "2026-10-19", 8], ["c", "2026-10-19", 4], ["d", "2026-10-19", null], ["e", "2026-10-19", null],
      ],
    }),
  );
  const v = buildLandscapeView(ds);

  it("valeur = rankedAverage des positions retenues, avec sa base", () => {
    expect(v.averagePosition.value).toBe(rankedAverage([2, 8, 4, null, null]).value);
    expect(v.averagePosition.value).toBe(4.7);
    expect(v.observedAveragePosition).toBe(v.averagePosition.value);
    expect(v.averagePositionBasis).toEqual({ ranked: 3, total: 5 });
    expect(v.unrankedCount).toBe(2);
  });

  it("courbe : une valeur par semaine, sans compter les non classés ; semaine sans aucun classé omise", () => {
    expect(v.averagePosition.sparkline).toEqual([6.7, 4.7]); // (6 + 10 + 4) / 3 puis (2 + 8 + 4) / 3
    const none = buildLandscapeView(decorate(makeDataset({ keywords: [{ id: "a" }], points: [["a", "2026-10-12", 3], ["a", "2026-10-19", null]] })));
    expect(none.averagePosition.value).toBeNull();
    expect(none.averagePosition.sparkline).toEqual([3]);
    expect(none.averagePositionBasis).toEqual({ ranked: 0, total: 1 });
  });

  it("l'ancienne moyenne pénalisée reste disponible pour les lecteurs hors Positions", () => {
    expect(computeIndicators([{ position: 2, volume: 1 }, { position: null, volume: 1 }]).averagePosition).toBe(51);
  });
});

describe("variation de position moyenne", () => {
  // 5 mots-clés dont 1 non classé aux deux dates : l'ancienne différence de moyennes pénalisées donnait +0,8, la courbe +1,0.
  const keywords: TestKeyword[] = ["a", "b", "c", "d", "e"].map((id) => ({ id, volume: 100 }));
  const ds = decorate(
    makeDataset({
      keywords,
      points: [
        ["a", "2026-10-12", 5], ["b", "2026-10-12", 5], ["c", "2026-10-12", 5], ["d", "2026-10-12", 5], ["e", "2026-10-12", null],
        ["a", "2026-10-19", 4], ["b", "2026-10-19", 4], ["c", "2026-10-19", 4], ["d", "2026-10-19", 4], ["e", "2026-10-19", null],
      ],
    }),
  );

  it("= écart des moyennes observées, cohérent avec les deux derniers points de la courbe", () => {
    const v = buildLandscapeView(ds);
    const [v7] = v.variations;
    const curve = v.averagePosition.sparkline;
    expect(curve.slice(-2)).toEqual([5, 4]);
    expect(v7.averagePositionPlaces).toBe(1.0);
    expect(v7.averagePositionPlaces).toBe(curve[curve.length - 2] - curve[curve.length - 1]);
    // l'ancienne définition (moyennes pénalisées) donnait 0,8
    const penalized = (a: (number | null)[]) => computeIndicators(a.map((position) => ({ position, volume: 100 }))).averagePosition ?? 0;
    expect(Math.round((penalized([5, 5, 5, 5, null]) - penalized([4, 4, 4, 4, null])) * 10) / 10).toBe(0.8);
  });

  it("null quand l'une des deux semaines n'a aucun classé", () => {
    const none = decorate(makeDataset({ keywords: [{ id: "a" }], points: [["a", "2026-10-12", null], ["a", "2026-10-19", 3]] }));
    expect(computeVariation(buildIndex(none), "2026-10-19", 7).averagePositionPlaces).toBeNull();
    const back = decorate(makeDataset({ keywords: [{ id: "a" }], points: [["a", "2026-10-12", 3], ["a", "2026-10-19", null]] }));
    expect(computeVariation(buildIndex(back), "2026-10-19", 7).averagePositionPlaces).toBeNull();
  });
});
