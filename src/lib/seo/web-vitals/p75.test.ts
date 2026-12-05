import { describe, expect, it } from "vitest";
import { rateVital, VITAL_METRICS } from "./metrics";
import {
  addToAggregate,
  applySample,
  clampToRating,
  emptyAggregate,
  finalizeAggregate,
  p75RatingFromCounts,
  stepP75,
  type VitalCell,
} from "./p75";

/** Générateur pseudo-aléatoire déterministe (congruentiel linéaire). */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (s + 0.5) / 4294967296;
  };
}
const normal = (r: () => number) => Math.sqrt(-2 * Math.log(r())) * Math.cos(2 * Math.PI * r());
/** Vrai p75 d'un échantillon : mesure de rang ⌈0,75·n⌉. */
const exactP75 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.ceil(0.75 * xs.length) - 1];
const feed = (metric: (typeof VITAL_METRICS)[number], xs: number[]): VitalCell => xs.reduce<VitalCell | null>((c, x) => applySample(metric, c, x), null)!;

describe("classe du p75 d'après les compteurs exacts", () => {
  it("bon si au moins 75 % de bonnes mesures, à améliorer si bonnes + moyennes ≥ 75 %, mauvais sinon", () => {
    expect(p75RatingFromCounts({ goodCount: 0, needsImprovementCount: 0, poorCount: 0 })).toBeNull();
    expect(p75RatingFromCounts({ goodCount: 3, needsImprovementCount: 1, poorCount: 0 })).toBe("good");
    expect(p75RatingFromCounts({ goodCount: 2, needsImprovementCount: 1, poorCount: 1 })).toBe("needs-improvement");
    expect(p75RatingFromCounts({ goodCount: 2, needsImprovementCount: 0, poorCount: 2 })).toBe("poor");
    // n = 5 : rang ⌈3,75⌉ = 4 ; 4 bonnes → le p75 est bon, 3 bonnes → non.
    expect(p75RatingFromCounts({ goodCount: 4, needsImprovementCount: 0, poorCount: 1 })).toBe("good");
    expect(p75RatingFromCounts({ goodCount: 3, needsImprovementCount: 0, poorCount: 2 })).toBe("poor");
  });

  it("concorde avec le vrai p75 sur des échantillons aléatoires", () => {
    const r = rng(42);
    for (let t = 0; t < 300; t++) {
      const n = 1 + Math.floor(r() * 40);
      const xs = Array.from({ length: n }, () => Math.round(r() * 6000));
      const counts = { goodCount: 0, needsImprovementCount: 0, poorCount: 0 };
      for (const x of xs) {
        const rating = rateVital("LCP", x);
        if (rating === "good") counts.goodCount++;
        else if (rating === "needs-improvement") counts.needsImprovementCount++;
        else counts.poorCount++;
      }
      expect(p75RatingFromCounts(counts)).toBe(rateVital("LCP", exactP75(xs)));
    }
  });

  it("encadre une valeur dans l'intervalle de la classe, seuils compris du bon côté", () => {
    expect(clampToRating("LCP", 3000, "good")).toBe(2500);
    expect(clampToRating("LCP", 1000, "good")).toBe(1000);
    const ni = clampToRating("LCP", 1000, "needs-improvement");
    expect(rateVital("LCP", ni)).toBe("needs-improvement");
    expect(ni).toBeCloseTo(2500, 3);
    expect(clampToRating("LCP", 9000, "needs-improvement")).toBe(4000);
    expect(rateVital("CLS", clampToRating("CLS", 0.01, "poor"))).toBe("poor");
    expect(clampToRating("CLS", Number.NaN, "good")).toBe(0);
  });
});

describe("mise à jour incrémentale", () => {
  it("première mesure : p75 = la mesure, compteurs à 1", () => {
    expect(applySample("INP", null, 120)).toEqual({ p75: 120, samples: 1, goodCount: 1, needsImprovementCount: 0, poorCount: 0 });
    expect(applySample("CLS", null, 0.3)).toMatchObject({ p75: 0.3, poorCount: 1 });
  });

  it("monte quand la mesure dépasse l'estimation, descend sinon, pas décroissant", () => {
    const up = stepP75("LCP", 1000, 2, 5000);
    const down = stepP75("LCP", 1000, 2, 500);
    expect(up).toBeGreaterThan(1000);
    expect(down).toBeLessThan(1000);
    expect(stepP75("LCP", 1000, 1000, 5000) - 1000).toBeLessThan(up - 1000);
    // Une valeur aberrante ne fait pas exploser l'estimation (échelle logarithmique, pas borné).
    expect(stepP75("LCP", 1000, 2, 120_000)).toBeLessThan(1700);
  });

  it("ne perd aucun compteur et garde une note de p75 exacte, quel que soit l'ordre", () => {
    const r = rng(7);
    for (let t = 0; t < 50; t++) {
      const xs = Array.from({ length: 1 + Math.floor(r() * 80) }, () => r() * 6000);
      const cell = feed("LCP", xs);
      expect(cell.samples).toBe(xs.length);
      expect(cell.goodCount + cell.needsImprovementCount + cell.poorCount).toBe(xs.length);
      expect(rateVital("LCP", cell.p75)).toBe(rateVital("LCP", exactP75(xs)));
    }
  });

  it("précision : écart médian au vrai p75 sous 6 % à 100 mesures et sous 4 % à 1 000 (lois log-normales)", () => {
    const medianError = (n: number) => {
      const errs: number[] = [];
      for (let t = 0; t < 200; t++) {
        const r = rng(t * 7919 + n);
        const sigma = 0.4 + r() * 0.8;
        const mu = Math.log(1500);
        const xs = Array.from({ length: n }, () => Math.exp(mu + sigma * normal(r)));
        errs.push(Math.abs(feed("LCP", xs).p75 / exactP75(xs) - 1));
      }
      return errs.sort((a, b) => a - b)[100];
    };
    expect(medianError(100)).toBeLessThan(0.06);
    expect(medianError(1000)).toBeLessThan(0.04);
  });

  it("CLS (beaucoup de zéros) : reste ≥ 0 et proche du vrai p75", () => {
    const r = rng(3);
    const xs = Array.from({ length: 500 }, () => (r() < 0.5 ? 0 : r() * 0.2));
    const cell = feed("CLS", xs);
    expect(cell.p75).toBeGreaterThanOrEqual(0);
    expect(Math.abs(cell.p75 - exactP75(xs))).toBeLessThan(0.03);
  });
});

describe("agrégation sur une période", () => {
  it("vide → p75 nul", () => {
    expect(finalizeAggregate("LCP", emptyAggregate())).toEqual({ p75: null, rating: null, samples: 0, good: 0, needsImprovement: 0, poor: 0, goodShare: null });
  });

  it("moyenne pondérée par les mesures, part de bonnes mesures", () => {
    const a: VitalCell = { p75: 1000, samples: 30, goodCount: 30, needsImprovementCount: 0, poorCount: 0 };
    const b: VitalCell = { p75: 2000, samples: 10, goodCount: 10, needsImprovementCount: 0, poorCount: 0 };
    const out = finalizeAggregate("LCP", addToAggregate(addToAggregate(emptyAggregate(), a), b));
    expect(out.p75).toBe(1250);
    expect(out.rating).toBe("good");
    expect(out.samples).toBe(40);
    expect(out.goodShare).toBe(1);
  });

  it("la note suit les compteurs sommés même si la moyenne pondérée tombe dans une autre classe", () => {
    // Jour 1 : 10 mesures toutes bonnes (p75 2400) ; jour 2 : 10 mesures, 5 mauvaises (p75 4500).
    const a: VitalCell = { p75: 2400, samples: 10, goodCount: 10, needsImprovementCount: 0, poorCount: 0 };
    const b: VitalCell = { p75: 4500, samples: 10, goodCount: 5, needsImprovementCount: 0, poorCount: 5 };
    const out = finalizeAggregate("LCP", addToAggregate(addToAggregate(emptyAggregate(), a), b));
    // 15 bonnes sur 20 = 75 % → p75 bon : la moyenne 3450 est ramenée à 2500.
    expect(out.rating).toBe("good");
    expect(out.p75).toBe(2500);
    expect(out.goodShare).toBe(0.75);
  });
});
