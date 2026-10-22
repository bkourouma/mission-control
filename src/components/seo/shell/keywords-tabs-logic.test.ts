import { describe, expect, it } from "vitest";
import { activeKeywordsTab, KEYWORDS_TABS } from "./keywords-tabs-logic";

describe("KEYWORDS_TABS", () => {
  it("quatre sous-onglets dans l'ordre", () => {
    expect(KEYWORDS_TABS.map((t) => t.id)).toEqual(["explorer", "idees", "strategie", "listes"]);
    expect(KEYWORDS_TABS.map((t) => t.label)).toEqual(["Explorer", "Idées", "Stratégie", "Listes"]);
  });
  it("href : Explorer est la racine de Mots-clés, les autres ont leur segment", () => {
    expect(KEYWORDS_TABS.map((t) => t.href("abc"))).toEqual([
      "/seo/abc/mots-cles",
      "/seo/abc/mots-cles/idees",
      "/seo/abc/mots-cles/strategie",
      "/seo/abc/mots-cles/listes",
    ]);
  });
  it("href encode l'identifiant du site", () => {
    expect(KEYWORDS_TABS[1].href("a b")).toBe("/seo/a%20b/mots-cles/idees");
  });
});

describe("activeKeywordsTab", () => {
  it("racine : Explorer, avec ou sans barre finale", () => {
    expect(activeKeywordsTab("/seo/abc/mots-cles")).toBe("explorer");
    expect(activeKeywordsTab("/seo/abc/mots-cles/")).toBe("explorer");
  });
  it("chaque segment active son onglet", () => {
    for (const t of KEYWORDS_TABS.slice(1)) expect(activeKeywordsTab(t.href("abc"))).toBe(t.id);
    expect(activeKeywordsTab("/seo/abc/mots-cles/listes/")).toBe("listes");
  });
  it("sous-chemins profonds : l'onglet parent reste actif", () => {
    expect(activeKeywordsTab("/seo/abc/mots-cles/listes/l1")).toBe("listes");
    expect(activeKeywordsTab("/seo/abc/mots-cles/idees/a/b")).toBe("idees");
  });
  it("segment inconnu : Explorer", () => {
    expect(activeKeywordsTab("/seo/abc/mots-cles/inconnu")).toBe("explorer");
  });
  it("chemin hors de Mots-clés : null", () => {
    expect(activeKeywordsTab("/seo/abc")).toBeNull();
    expect(activeKeywordsTab("/seo/abc/positions/idees")).toBeNull();
    expect(activeKeywordsTab("/seo/abc/mots-cles-autres")).toBeNull();
    expect(activeKeywordsTab("/seo")).toBeNull();
    expect(activeKeywordsTab("/ailleurs/abc/mots-cles")).toBeNull();
  });
});
