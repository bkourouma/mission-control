import { describe, expect, it } from "vitest";
import {
  AUDIT_REPORT_IDS,
  AUDIT_REPORT_LABELS,
  AUDIT_SEVERITIES,
  AUDIT_SEVERITY_LABELS,
  computeHealthScore,
  healthBand,
} from "./types";

describe("healthBand", () => {
  it.each([
    [0, "faible"],
    [30, "faible"],
    [31, "moyen"],
    [70, "moyen"],
    [71, "bon"],
    [90, "bon"],
    [91, "excellent"],
    [100, "excellent"],
  ])("score %s -> %s", (score, band) => {
    expect(healthBand(score)).toBe(band);
  });

  it("arrondit avant de classer et borne les valeurs hors échelle", () => {
    expect(healthBand(30.4)).toBe("faible");
    expect(healthBand(30.6)).toBe("moyen");
    expect(healthBand(-5)).toBe("faible");
    expect(healthBand(250)).toBe("excellent");
    expect(healthBand(Number.NaN)).toBe("faible");
  });
});

describe("computeHealthScore", () => {
  it("renvoie null quand aucune page n'a été explorée", () => {
    expect(computeHealthScore(0, 0)).toBeNull();
    expect(computeHealthScore(5, -1)).toBeNull();
  });

  it("calcule pages sans erreur / pages explorées x 100, à une décimale", () => {
    expect(computeHealthScore(50, 100)).toBe(50);
    expect(computeHealthScore(1, 3)).toBe(33.3);
    expect(computeHealthScore(0, 10)).toBe(0);
    expect(computeHealthScore(10, 10)).toBe(100);
  });

  it("n'affiche jamais 100 tant qu'une page a une erreur", () => {
    expect(computeHealthScore(9999, 10000)).toBe(99.9);
    expect(computeHealthScore(99999, 100000)).toBe(99.9);
  });

  it("borne les entrées incohérentes", () => {
    expect(computeHealthScore(20, 10)).toBe(100);
    expect(computeHealthScore(-3, 10)).toBe(0);
  });
});

describe("libellés", () => {
  it("couvrent tous les niveaux et tous les rapports, en français", () => {
    expect(AUDIT_SEVERITY_LABELS).toEqual({ ERROR: "Erreur", WARNING: "Avertissement", NOTICE: "Remarque" });
    expect(Object.keys(AUDIT_SEVERITY_LABELS).sort()).toEqual([...AUDIT_SEVERITIES].sort());
    expect(Object.keys(AUDIT_REPORT_LABELS).sort()).toEqual([...AUDIT_REPORT_IDS].sort());
    expect(Object.values(AUDIT_REPORT_LABELS)).toEqual([
      "Exploration",
      "Robots.txt",
      "HTTPS",
      "International",
      "Performance",
      "Maillage interne",
      "Contenu et balises",
      "Balisage",
    ]);
  });
});
