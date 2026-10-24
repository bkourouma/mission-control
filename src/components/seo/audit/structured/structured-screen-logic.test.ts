import { describe, expect, it } from "vitest";
import { STRUCTURED_OLD_AUDIT_MESSAGE } from "./structured-logic";
import {
  EMPTY_FILTERS,
  FALLBACK_ERROR,
  errorMessage,
  exportUrl,
  hasActiveFilter,
  issuesUrl,
  overviewUrl,
  pageCountOf,
  pageDetailUrl,
  parseSeverity,
  parseSyntax,
  rangeText,
  setFilter,
  setPageNumber,
  toggleTypeFilter,
  typeOptions,
  viewStateOf,
} from "./structured-screen-logic";

describe("adresses d'API", () => {
  it("synthèse", () => {
    expect(overviewUrl("a b", null)).toBe("/api/seo/a%20b/audit/donnees-structurees");
    expect(overviewUrl("s1", "x1")).toBe("/api/seo/s1/audit/donnees-structurees?audit=x1");
  });
  it("problèmes : filtres, pagination et encodage", () => {
    const f = { ...EMPTY_FILTERS, type: "Product", severity: "error" as const, syntax: "jsonld" as const, search: " /blog & ", pageNumber: 3 };
    const u = new URL(issuesUrl("s1", "x1", f, 25), "http://x");
    expect(u.pathname).toBe("/api/seo/s1/audit/donnees-structurees/problemes");
    expect(Object.fromEntries(u.searchParams)).toEqual({ audit: "x1", type: "Product", gravite: "error", syntaxe: "jsonld", page: "/blog &", numero: "3", taille: "25" });
  });
  it("problèmes sans filtre", () => {
    expect(issuesUrl("s1", null, EMPTY_FILTERS, 10)).toBe("/api/seo/s1/audit/donnees-structurees/problemes?numero=1&taille=10");
  });
  it("détail d'une page", () => {
    expect(pageDetailUrl("s1", "x1", "https://e.fr/a?b=1")).toBe("/api/seo/s1/audit/donnees-structurees/page?audit=x1&url=https%3A%2F%2Fe.fr%2Fa%3Fb%3D1");
  });
  it("export : filtres sans pagination", () => {
    expect(exportUrl("s1", "x1", { ...EMPTY_FILTERS, type: "Offer", pageNumber: 4 })).toBe("/api/seo/s1/audit/donnees-structurees/export?audit=x1&type=Offer");
  });
});

describe("transitions de filtres", () => {
  it("un changement de filtre revient à la page 1", () => {
    const f = { ...EMPTY_FILTERS, pageNumber: 5 };
    expect(setFilter(f, "severity", "warning")).toMatchObject({ severity: "warning", pageNumber: 1 });
  });
  it("une valeur identique ne change rien", () => {
    const f = { ...EMPTY_FILTERS, pageNumber: 5 };
    expect(setFilter(f, "type", null)).toBe(f);
  });
  it("le clic sur un type bascule le filtre", () => {
    const a = toggleTypeFilter(EMPTY_FILTERS, "Product");
    expect(a.type).toBe("Product");
    expect(toggleTypeFilter(a, "Product").type).toBeNull();
    expect(toggleTypeFilter(a, "Offer").type).toBe("Offer");
  });
  it("la pagination reste dans les bornes", () => {
    expect(setPageNumber(EMPTY_FILTERS, 9, 3).pageNumber).toBe(3);
    expect(setPageNumber(EMPTY_FILTERS, -2, 3).pageNumber).toBe(1);
    expect(setPageNumber(EMPTY_FILTERS, Number.NaN, 3).pageNumber).toBe(1);
  });
  it("filtre actif", () => {
    expect(hasActiveFilter(EMPTY_FILTERS)).toBe(false);
    expect(hasActiveFilter({ ...EMPTY_FILTERS, search: "  " })).toBe(false);
    expect(hasActiveFilter({ ...EMPTY_FILTERS, syntax: "rdfa" })).toBe(true);
  });
});

describe("pagination et valeurs", () => {
  it("compte les pages et formate la plage", () => {
    expect(pageCountOf(0, 25)).toBe(1);
    expect(pageCountOf(51, 25)).toBe(3);
    expect(rangeText(0, 1, 25)).toBe("0 résultat");
    expect(rangeText(51, 3, 25)).toBe("51–51 sur 51");
  });
  it("n'accepte que les valeurs connues", () => {
    expect(parseSeverity("error")).toBe("error");
    expect(parseSeverity("x")).toBeNull();
    expect(parseSyntax("microdata")).toBe("microdata");
    expect(parseSyntax("")).toBeNull();
  });
});

describe("état d'affichage", () => {
  it("audit absent, ancien, prêt", () => {
    expect(viewStateOf({ audit: null, hasDetail: false })).toEqual({ kind: "empty" });
    expect(viewStateOf({ audit: "a", hasDetail: false })).toEqual({ kind: "old", message: STRUCTURED_OLD_AUDIT_MESSAGE });
    expect(viewStateOf({ audit: "a", hasDetail: false, message: "Relancez." })).toEqual({ kind: "old", message: "Relancez." });
    expect(viewStateOf({ audit: "a", hasDetail: true })).toEqual({ kind: "ready" });
  });
  it("options de type : garde le type filtré", () => {
    expect(typeOptions([{ type: "A" }], "B")).toEqual(["A", "B"]);
    expect(typeOptions([{ type: "A" }], "A")).toEqual(["A"]);
  });
  it("message d'erreur", () => {
    expect(errorMessage(new Error("Oups"))).toBe("Oups");
    expect(errorMessage("x")).toBe(FALLBACK_ERROR);
  });
});
