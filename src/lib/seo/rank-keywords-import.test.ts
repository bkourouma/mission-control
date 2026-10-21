import { describe, expect, it } from "vitest";
import { MAX_KEYWORDS_PER_SITE, MAX_QUERY_LENGTH, MAX_TAGS_PER_KEYWORD, normalizePage, normalizeQuery, normalizeTags } from "./rank-keywords-import";

describe("constantes de validation", () => {
  it("plafond et longueur maximale", () => {
    expect(MAX_KEYWORDS_PER_SITE).toBe(500);
    expect(MAX_QUERY_LENGTH).toBe(120);
  });
});

describe("normalizeQuery / normalizeTags", () => {
  it("minuscules et espaces repliés", () => {
    expect(normalizeQuery("  Chaussures  ROUGES \t homme ")).toBe("chaussures rouges homme");
  });
  it("étiquettes : séparateurs, doublons, vides", () => {
    expect(normalizeTags("Blog| guide ,blog;; ")).toEqual(["blog", "guide"]);
  });
  it("étiquettes : nombre borné", () => {
    expect(normalizeTags(Array.from({ length: 30 }, (_, i) => `t${i}`))).toHaveLength(MAX_TAGS_PER_KEYWORD);
  });
});

describe("normalizePage", () => {
  it("vide : null ; chemin et adresse http(s) acceptés", () => {
    expect(normalizePage("  ")).toBeNull();
    expect(normalizePage("/blog/article")).toBe("/blog/article");
    expect(normalizePage("https://exemple.com/a")).toBe("https://exemple.com/a");
  });
  it("refuse le reste", () => {
    expect(normalizePage("//exemple.com")).toBe("invalid");
    expect(normalizePage("ftp://exemple.com")).toBe("invalid");
    expect(normalizePage("pas une page")).toBe("invalid");
  });
});
