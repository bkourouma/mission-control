import { describe, expect, it } from "vitest";
import {
  bucketResponseTime,
  buildDepthDistribution,
  buildResponseTimeDistribution,
  buildStatusDistribution,
  distributionPercents,
  distributionSummary,
  largestRemainderPercents,
} from "./distributions-logic";

describe("bucketResponseTime", () => {
  it("respecte les bornes", () => {
    expect(bucketResponseTime(0)).toBe(0);
    expect(bucketResponseTime(500)).toBe(0);
    expect(bucketResponseTime(501)).toBe(1);
    expect(bucketResponseTime(1000)).toBe(1);
    expect(bucketResponseTime(1001)).toBe(2);
    expect(bucketResponseTime(3000)).toBe(2);
    expect(bucketResponseTime(3001)).toBe(3);
  });
  it("ignore null, NaN et négatif", () => {
    expect(bucketResponseTime(null)).toBeNull();
    expect(bucketResponseTime(NaN)).toBeNull();
    expect(bucketResponseTime(-5)).toBeNull();
  });
});

describe("largestRemainderPercents", () => {
  it("somme toujours 100", () => {
    expect(largestRemainderPercents([1, 1, 1])).toEqual([34, 33, 33]);
    expect(largestRemainderPercents([1, 2, 4, 7, 9]).reduce((a, b) => a + b, 0)).toBe(100);
    expect(largestRemainderPercents([5])).toEqual([100]);
  });
  it("total 0 : que des zéros", () => {
    expect(largestRemainderPercents([0, 0, 0])).toEqual([0, 0, 0]);
    expect(largestRemainderPercents([])).toEqual([]);
  });
  it("ne donne rien à une tranche vide", () => {
    expect(largestRemainderPercents([1, 0, 2])).toEqual([33, 0, 67]);
  });
});

describe("répartitions", () => {
  it("temps de réponse : tranches, null ignoré", () => {
    const d = buildResponseTimeDistribution([100, 500, 700, 1000, 2000, 5000, null]);
    expect(d.buckets.map((b) => b.label)).toEqual(["0 à 0,5 s", "0,5 à 1 s", "1 à 3 s", "Plus de 3 s"]);
    expect(d.buckets.map((b) => b.count)).toEqual([2, 2, 1, 1]);
    expect(d.total).toBe(6);
    expect(distributionPercents(d).reduce((a, b) => a + b, 0)).toBe(100);
  });
  it("profondeur : 5 et plus regroupés", () => {
    const d = buildDepthDistribution([0, 1, 5, 6, 12, null]);
    expect(d.buckets.map((b) => b.count)).toEqual([1, 1, 0, 0, 0, 3]);
    expect(d.total).toBe(5);
  });
  it("codes HTTP : classes et sans réponse", () => {
    const d = buildStatusDistribution([200, 204, 301, 404, 410, 500, null, 0]);
    expect(d.buckets.map((b) => b.count)).toEqual([2, 1, 2, 1, 2]);
    expect(d.total).toBe(8);
  });
  it("listes vides : total 0 sans plantage", () => {
    for (const d of [buildResponseTimeDistribution([]), buildDepthDistribution([]), buildStatusDistribution([])]) {
      expect(d.total).toBe(0);
      expect(distributionPercents(d).every((p) => p === 0)).toBe(true);
      expect(distributionSummary(d)).toContain("aucune donnée");
    }
  });
  it("le résumé texte porte libellés, nombres et pourcentages", () => {
    const s = distributionSummary(buildStatusDistribution([200, 404]));
    expect(s).toContain("2xx (succès)");
    expect(s).toContain("(50 %)");
  });
});
