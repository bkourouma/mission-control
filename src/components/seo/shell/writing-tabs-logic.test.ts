import { describe, expect, it } from "vitest";
import { activeWritingTab, WRITING_TABS } from "./writing-tabs-logic";

describe("WRITING_TABS", () => {
  it("trois sous-onglets dans l'ordre", () => {
    expect(WRITING_TABS.map((t) => t.id)).toEqual(["documents", "fiche-site", "optimiser"]);
    expect(WRITING_TABS.map((t) => t.label)).toEqual(["Documents", "Fiche du site", "Optimiser une page"]);
  });
  it("href : Documents est la racine de Rédaction, les autres ont leur segment", () => {
    expect(WRITING_TABS.map((t) => t.href("abc"))).toEqual([
      "/seo/abc/redaction",
      "/seo/abc/redaction/fiche-site",
      "/seo/abc/redaction/optimiser",
    ]);
  });
  it("href encode l'identifiant du site", () => {
    expect(WRITING_TABS[2].href("a b")).toBe("/seo/a%20b/redaction/optimiser");
  });
});

describe("activeWritingTab", () => {
  it("racine : Documents, avec ou sans barre finale", () => {
    expect(activeWritingTab("/seo/abc/redaction")).toBe("documents");
    expect(activeWritingTab("/seo/abc/redaction/")).toBe("documents");
  });
  it("chaque segment active son onglet", () => {
    for (const t of WRITING_TABS.slice(1)) expect(activeWritingTab(t.href("abc"))).toBe(t.id);
    expect(activeWritingTab("/seo/abc/redaction/fiche-site/")).toBe("fiche-site");
  });
  it("un identifiant de document active Documents", () => {
    expect(activeWritingTab("/seo/abc/redaction/clx123")).toBe("documents");
    expect(activeWritingTab("/seo/abc/redaction/clx123/")).toBe("documents");
    expect(activeWritingTab("/seo/abc/redaction/clx123/versions")).toBe("documents");
  });
  it("sous-chemins d'un onglet : l'onglet reste actif", () => {
    expect(activeWritingTab("/seo/abc/redaction/optimiser/x")).toBe("optimiser");
  });
  it("chemin hors de Rédaction : null", () => {
    expect(activeWritingTab("/seo/abc")).toBeNull();
    expect(activeWritingTab("/seo/abc/mots-cles/optimiser")).toBeNull();
    expect(activeWritingTab("/seo/abc/redactions")).toBeNull();
    expect(activeWritingTab("/seo")).toBeNull();
    expect(activeWritingTab("/ailleurs/abc/redaction")).toBeNull();
  });
});
