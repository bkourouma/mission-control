import { describe, expect, it } from "vitest";
import {
  formatScore,
  formatScoreDelta,
  gaugeAltText,
  optimizationNote,
  gaugeAngle,
  gaugeArcPath,
  gaugePoint,
  normalizeScore,
  scoreBand,
  scoreDeltaPoints,
} from "./health-gauge-logic";

const norm = (s: string) => s.replace(/[  ]/g, " ");

describe("scoreBand : bornes", () => {
  it.each([
    [0, "faible"],
    [30, "faible"],
    [31, "moyen"],
    [70, "moyen"],
    [71, "bon"],
    [90, "bon"],
    [91, "excellent"],
    [100, "excellent"],
  ] as const)("%s -> %s", (score, band) => {
    expect(scoreBand(score)).toBe(band);
  });
  it("arrondit avant de choisir la tranche", () => {
    expect(scoreBand(30.4)).toBe("faible");
    expect(scoreBand(30.5)).toBe("moyen");
  });
  it("null et valeurs invalides : pas de tranche", () => {
    expect(scoreBand(null)).toBeNull();
    expect(scoreBand(undefined)).toBeNull();
    expect(scoreBand(Number.NaN)).toBeNull();
  });
});

describe("formatScore", () => {
  it("entier sans décimale, sinon une décimale (virgule)", () => {
    expect(formatScore(87)).toBe("87");
    expect(formatScore(87.5)).toBe("87,5");
    expect(formatScore(99.9)).toBe("99,9");
    expect(formatScore(72.44)).toBe("72,4");
  });
  it("un arrondi à l'entier ne laisse pas de décimale", () => {
    expect(formatScore(72.96)).toBe("73");
  });
  it("null : tiret", () => {
    expect(formatScore(null)).toBe("—");
    expect(formatScore(Number.POSITIVE_INFINITY)).toBe("—");
  });
  it("borne dans 0-100", () => {
    expect(formatScore(140)).toBe("100");
    expect(formatScore(-3)).toBe("0");
    expect(normalizeScore(-3)).toBe(0);
  });
});

describe("géométrie de l'arc", () => {
  it("angle proportionnel au score", () => {
    expect(gaugeAngle(0)).toBe(0);
    expect(gaugeAngle(50)).toBe(90);
    expect(gaugeAngle(100)).toBe(180);
    expect(gaugeAngle(null)).toBe(0);
  });
  it("extrémités du demi-cercle", () => {
    expect(gaugePoint(100, 100, 80, 0)).toEqual({ x: 20, y: 100 });
    expect(gaugePoint(100, 100, 80, 90)).toEqual({ x: 100, y: 20 });
    expect(gaugePoint(100, 100, 80, 180)).toEqual({ x: 180, y: 100 });
  });
  it("tracé : vide si angle nul, sinon un arc", () => {
    expect(gaugeArcPath(100, 100, 80, 0)).toBe("");
    expect(gaugeArcPath(100, 100, 80, 90)).toBe("M 20 100 A 80 80 0 0 1 100 20");
    expect(gaugeArcPath(100, 100, 80, 999)).toBe("M 20 100 A 80 80 0 0 1 180 100");
  });
});

describe("texte alternatif", () => {
  it("score connu", () => {
    expect(gaugeAltText(72.4)).toBe("Score de santé : 72,4 sur 100, niveau bon.");
  });
  it("score absent", () => {
    expect(gaugeAltText(null)).toContain("indisponible");
  });
});

describe("variation", () => {
  it("en points, arrondie à 0,1", () => {
    expect(scoreDeltaPoints(72.4, 68)).toBe(4.4);
    expect(scoreDeltaPoints(60, 70)).toBe(-10);
  });
  it("null si une valeur manque", () => {
    expect(scoreDeltaPoints(null, 70)).toBeNull();
    expect(scoreDeltaPoints(70, undefined)).toBeNull();
  });
  it("texte", () => {
    expect(norm(formatScoreDelta(4.4))).toBe("+4,4 pts");
    expect(formatScoreDelta(null)).toBe("—");
  });
});

describe("score d'optimisation", () => {
  it("texte alternatif selon le type de jauge", () => {
    expect(gaugeAltText(61.3, "optimization")).toBe("Score d'optimisation : 61,3 sur 100, niveau moyen.");
    expect(gaugeAltText(null, "optimization")).toContain("calculé à partir du prochain audit");
    expect(gaugeAltText(null)).toContain("aucune page");
  });
  it("mention d'absence : seulement si la santé existe et l'optimisation manque", () => {
    expect(optimizationNote(80, null)).toBe("Score calculé à partir du prochain audit.");
    expect(optimizationNote(80, 60)).toBeNull();
    expect(optimizationNote(null, null)).toBeNull();
  });
});
