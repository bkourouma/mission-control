import { describe, expect, it } from "vitest";
import {
  bucketOf, isKeywordIntent, isLabsCacheFresh, isRankDevice, isSerpFeature, parseJsonArray, parseRankResults,
  parseFeatureHolders, parseSerpFeatures, parseTags, parseTrend, weekStartOf,
} from "./rank-types";

describe("weekStartOf", () => {
  it("un lundi reste lui-même", () => {
    expect(weekStartOf(new Date("2026-10-19T00:00:00Z"))).toBe("2026-10-19");
    expect(weekStartOf(new Date("2026-10-19T23:59:59Z"))).toBe("2026-10-19");
  });
  it("milieu de semaine : revient au lundi", () => {
    expect(weekStartOf(new Date("2026-10-21T12:00:00Z"))).toBe("2026-10-19");
  });
  it("dimanche : reste dans la semaine commencée le lundi précédent, même à 23 h 30 UTC", () => {
    expect(weekStartOf(new Date("2026-10-25T00:00:00Z"))).toBe("2026-10-19");
    expect(weekStartOf(new Date("2026-10-25T23:30:00Z"))).toBe("2026-10-19");
    expect(weekStartOf(new Date("2026-10-26T00:00:00Z"))).toBe("2026-10-26");
  });
  it("changement de mois", () => {
    expect(weekStartOf(new Date("2026-11-01T10:00:00Z"))).toBe("2026-10-26");
  });
  it("changement d'année", () => {
    expect(weekStartOf(new Date("2026-01-01T10:00:00Z"))).toBe("2025-12-29");
    expect(weekStartOf(new Date("2027-01-03T23:30:00Z"))).toBe("2026-12-28");
  });
});

describe("bucketOf", () => {
  it("bornes des tranches", () => {
    const cases: [number, string][] = [
      [1, "top3"], [3, "top3"], [4, "4-10"], [10, "4-10"], [11, "11-20"], [20, "11-20"],
      [21, "21-50"], [50, "21-50"], [51, "51-100"], [100, "51-100"],
    ];
    for (const [pos, id] of cases) expect(bucketOf(pos), String(pos)).toBe(id);
  });
  it("non classé ou hors bornes : null", () => {
    expect(bucketOf(null)).toBeNull();
    expect(bucketOf(undefined)).toBeNull();
    expect(bucketOf(0)).toBeNull();
    expect(bucketOf(101)).toBeNull();
    expect(bucketOf(Number.NaN)).toBeNull();
    expect(bucketOf(Number.POSITIVE_INFINITY)).toBeNull();
  });
  it("position moyenne décimale : arrondie", () => {
    expect(bucketOf(3.4)).toBe("top3");
    expect(bucketOf(3.6)).toBe("4-10");
  });
});

describe("parseJsonArray", () => {
  it("texte vide, absent ou invalide : tableau vide", () => {
    expect(parseJsonArray(null)).toEqual([]);
    expect(parseJsonArray(undefined)).toEqual([]);
    expect(parseJsonArray("")).toEqual([]);
    expect(parseJsonArray("{pas du json")).toEqual([]);
  });
  it("JSON valide mais pas un tableau : tableau vide", () => {
    expect(parseJsonArray('{"a":1}')).toEqual([]);
    expect(parseJsonArray("3")).toEqual([]);
  });
  it("tableau décodé", () => {
    expect(parseJsonArray('[1,"a",null]')).toEqual([1, "a", null]);
  });
});

describe("parseSerpFeatures", () => {
  it("ignore les inconnus et les doublons", () => {
    expect(parseSerpFeatures('["images","inconnu","images",3,"video"]')).toEqual(["images", "video"]);
  });
  it("JSON invalide : vide", () => {
    expect(parseSerpFeatures("[images")).toEqual([]);
    expect(parseSerpFeatures(null)).toEqual([]);
  });
});

describe("parseFeatureHolders", () => {
  it("décode les éléments connus et leurs domaines", () => {
    expect(parseFeatureHolders(JSON.stringify({ images: ["a.com", "B.com"], video: ["youtube.com"] }))).toEqual({ images: ["a.com", "b.com"], video: ["youtube.com"] });
  });
  it("JSON invalide, tableau, null ou texte vide -> {}", () => {
    for (const raw of ["", null, undefined, "{pas du json", "[]", "null", "\"x\"", "12"]) expect(parseFeatureHolders(raw)).toEqual({});
  });
  it("ignore les éléments inconnus, les valeurs non chaînes, les doublons et les vides", () => {
    const raw = JSON.stringify({ inconnu: ["a.com"], images: ["a.com", 3, null, "", "a.com"], local_pack: "a.com", video: [] });
    expect(parseFeatureHolders(raw)).toEqual({ images: ["a.com"] });
  });
});

describe("parseRankResults", () => {
  it("ignore les entrées mal formées", () => {
    const text = JSON.stringify([[1, "a.fr", "https://a.fr/x"], [2, "b.fr"], ["3", "c.fr"], [4, 5], "texte", null, [Number.NaN, "d.fr"], [5]]);
    expect(parseRankResults(text)).toEqual([[1, "a.fr", "https://a.fr/x"], [2, "b.fr"]]);
  });
  it("url non textuelle : écartée, entrée conservée", () => {
    expect(parseRankResults('[[1,"a.fr",12]]')).toEqual([[1, "a.fr"]]);
  });
  it("JSON invalide : vide", () => {
    expect(parseRankResults("nope")).toEqual([]);
  });
});

describe("parseTags", () => {
  it("minuscules, espaces retirés, sans vide ni doublon", () => {
    expect(parseTags('[" Marque ","marque","","  ",3,"Blog"]')).toEqual(["marque", "blog"]);
  });
  it("JSON invalide : vide", () => {
    expect(parseTags("x")).toEqual([]);
  });
});

describe("parseTrend", () => {
  it("garde les nombres finis seulement", () => {
    expect(parseTrend('[10,"20",null,30,0]')).toEqual([10, 30, 0]);
    expect(parseTrend("pas du json")).toEqual([]);
  });
});

describe("isLabsCacheFresh", () => {
  const now = new Date("2026-10-31T12:00:00Z");
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);
  it("29 jours : valable", () => expect(isLabsCacheFresh(daysAgo(29), now)).toBe(true));
  it("30 jours : périmé", () => expect(isLabsCacheFresh(daysAgo(30), now)).toBe(false));
  it("hier : valable", () => expect(isLabsCacheFresh(daysAgo(1), now)).toBe(true));
});

describe("gardes de type", () => {
  it("isRankDevice", () => {
    expect(isRankDevice("desktop")).toBe(true);
    expect(isRankDevice("mobile")).toBe(true);
    expect(isRankDevice("tablet")).toBe(false);
    expect(isRankDevice(null)).toBe(false);
  });
  it("isSerpFeature", () => {
    expect(isSerpFeature("ai_overview")).toBe(true);
    expect(isSerpFeature("AI_OVERVIEW")).toBe(false);
    expect(isSerpFeature(1)).toBe(false);
  });
  it("isKeywordIntent", () => {
    expect(isKeywordIntent("transactional")).toBe(true);
    expect(isKeywordIntent("autre")).toBe(false);
    expect(isKeywordIntent(undefined)).toBe(false);
  });
});
