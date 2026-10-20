import { describe, expect, it } from "vitest";
import { formatCount, formatDelta, formatLongDate, formatPercent, formatPosition, pointsUnit, formatShortDate, formatSignedNumber, formatSignedPercent } from "./format";

// Intl fr-FR utilise des espaces insécables (fines) : on normalise pour comparer.
const n = (s: string) => s.replace(/[  ]/g, " ");

describe("formatCount", () => {
  it("sépare les milliers", () => {
    expect(n(formatCount(1234))).toBe("1 234");
    expect(formatCount(0)).toBe("0");
    expect(formatCount(-0)).toBe("0");
  });
  it("arrondit à l'entier", () => expect(n(formatCount(1234.6))).toBe("1 235"));
  it("compacte au-delà de 10 000 seulement si demandé", () => {
    expect(n(formatCount(12345, { compact: true }))).toBe("12,3 k");
    expect(n(formatCount(9999, { compact: true }))).toBe("9 999");
    expect(n(formatCount(2_500_000, { compact: true }))).toBe("2,5 M");
    expect(n(formatCount(999_950, { compact: true }))).toBe("1 M");
    expect(n(formatCount(999_949, { compact: true }))).toBe("999,9 k");
    expect(n(formatCount(-999_950, { compact: true }))).toBe("−1 M");
    expect(n(formatCount(12345))).toBe("12 345");
  });
  it("gère les négatifs avec le vrai signe moins", () => expect(n(formatCount(-1234))).toBe("−1 234"));
  it("renvoie un tiret pour null, undefined, NaN, Infinity", () => {
    for (const v of [null, undefined, NaN, Infinity, -Infinity]) expect(formatCount(v)).toBe("—");
  });
});

describe("formatPercent", () => {
  it("convertit une fraction", () => {
    expect(n(formatPercent(0.0432))).toBe("4,3 %");
    expect(n(formatPercent(0.0432, 2))).toBe("4,32 %");
    expect(n(formatPercent(0))).toBe("0,0 %");
    expect(n(formatPercent(1, 0))).toBe("100 %");
  });
  it("renvoie un tiret pour les valeurs invalides", () => {
    for (const v of [null, undefined, NaN, Infinity]) expect(formatPercent(v)).toBe("—");
  });
});

describe("formatPosition", () => {
  it("garde une décimale", () => {
    expect(formatPosition(7.43)).toBe("7,4");
    expect(formatPosition(7)).toBe("7,0");
  });
  it("renvoie un tiret pour les valeurs invalides", () => {
    for (const v of [null, undefined, NaN, Infinity]) expect(formatPosition(v)).toBe("—");
  });
});

describe("formatSignedPercent", () => {
  it("signe la variation", () => {
    expect(n(formatSignedPercent(0.125))).toBe("+12,5 %");
    expect(n(formatSignedPercent(-0.031))).toBe("−3,1 %");
  });
  it("n'affiche pas de signe pour zéro, y compris après arrondi", () => {
    expect(n(formatSignedPercent(0))).toBe("0,0 %");
    expect(n(formatSignedPercent(-0.00001))).toBe("0,0 %");
  });
  it("renvoie un tiret pour les valeurs invalides", () => {
    for (const v of [null, undefined, NaN, Infinity, -Infinity]) expect(formatSignedPercent(v)).toBe("—");
  });
});

describe("formatSignedNumber", () => {
  it("utilise U+2212 pour les négatifs", () => {
    expect(formatSignedNumber(-3)).toBe("−3");
    expect(formatSignedNumber(3)).toBe("+3");
    expect(formatSignedNumber(-1.2, 1)).toBe("−1,2");
    expect(n(formatSignedNumber(1234))).toBe("+1 234");
  });
  it("zéro sans signe", () => {
    expect(formatSignedNumber(0)).toBe("0");
    expect(formatSignedNumber(-0.04, 1)).toBe("0,0");
  });
  it("renvoie un tiret pour les valeurs invalides", () => {
    for (const v of [null, undefined, NaN, Infinity]) expect(formatSignedNumber(v)).toBe("—");
  });
});

describe("formatDelta", () => {
  it("ajoute l'unité", () => {
    expect(n(formatDelta(-1.2, 1, " pt"))).toBe("−1,2 pt");
    expect(formatDelta(2, 0)).toBe("+2");
  });
  it("renvoie un tiret sans unité parasite", () => expect(formatDelta(NaN, 1, " pt")).toBe("—"));
});

describe("dates", () => {
  it("formate sans décalage de fuseau", () => {
    expect(formatShortDate("2026-10-12")).toBe("12 oct.");
    expect(formatShortDate("2026-01-01")).toBe("1 janv.");
    expect(formatLongDate("2026-10-12")).toBe("lundi 12 octobre 2026");
  });
  it("renvoie un tiret pour une date invalide", () => {
    expect(formatShortDate("nope")).toBe("—");
    expect(formatLongDate("")).toBe("—");
  });
});

describe("pointsUnit", () => {
  it("singulier de 0 à 1,9", () => {
    expect(pointsUnit(0)).toBe(" pt");
    expect(pointsUnit(1)).toBe(" pt");
    expect(pointsUnit(-1.9)).toBe(" pt");
    expect(pointsUnit(1.96)).toBe(" pts");
  });
  it("pluriel à partir de 2, quel que soit le signe", () => {
    expect(pointsUnit(2)).toBe(" pts");
    expect(pointsUnit(-4.2)).toBe(" pts");
  });
  it("valeur absente : singulier", () => {
    expect(pointsUnit(null)).toBe(" pt");
    expect(pointsUnit(NaN)).toBe(" pt");
  });
});
