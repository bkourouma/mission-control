import { describe, expect, it } from "vitest";
import { readMaxKeywordsPerSite, readMonthlyCapUsd } from "./caps";

const cap = (v: string | undefined) => readMonthlyCapUsd(v === undefined ? {} : { DATAFORSEO_MONTHLY_CAP_USD: v });
const max = (v: string | undefined) => readMaxKeywordsPerSite(v === undefined ? {} : { SEO_MAX_KEYWORDS_PER_SITE: v });

describe("readMonthlyCapUsd", () => {
  it("garde 50 si la variable est absente ou vide", () => {
    expect(cap(undefined)).toBe(50);
    expect(cap("")).toBe(50);
    expect(cap("   ")).toBe(50);
  });
  it("accepte une valeur valide, entière ou décimale, espaces tolérés", () => {
    expect(cap("80")).toBe(80);
    expect(cap(" 25.5 ")).toBe(25.5);
    expect(cap("0.5")).toBe(0.5);
    expect(cap("1000")).toBe(1000);
  });
  it("retombe sur 50 pour zéro, négatif, hors bornes ou non numérique", () => {
    for (const bad of ["0", "0.0", "-5", "1000.01", "5000", "abc", "12abc", "NaN", "Infinity", "1e3", "0x10", "25,5"]) expect(cap(bad)).toBe(50);
  });
});

describe("readMaxKeywordsPerSite", () => {
  it("garde 500 si la variable est absente ou vide", () => {
    expect(max(undefined)).toBe(500);
    expect(max("")).toBe(500);
  });
  it("accepte un entier de 1 à 5 000", () => {
    expect(max("3")).toBe(3);
    expect(max("1")).toBe(1);
    expect(max(" 1200 ")).toBe(1200);
    expect(max("5000")).toBe(5000);
  });
  it("retombe sur 500 pour décimal, zéro, négatif, hors bornes ou non numérique", () => {
    for (const bad of ["12.5", "0", "-3", "5001", "99999999999999999999", "abc", "10x", "1e3"]) expect(max(bad)).toBe(500);
  });
});
