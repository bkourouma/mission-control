import { describe, expect, it } from "vitest";
import type { WritingDocumentSummary } from "@/lib/seo/writing/types";
import {
  EMPTY_CREATE_FORM,
  EMPTY_DOCUMENT_FILTERS,
  deletedSiteNotice,
  documentDisplayTitle,
  documentHref,
  filterDocuments,
  hasActiveFilters,
  modifiedText,
  normalizeText,
  sortDocuments,
  sourceText,
  statusBadge,
  validateCreateForm,
  wordCountText,
} from "./documents-logic";

function doc(over: Partial<WritingDocumentSummary>): WritingDocumentSummary {
  return {
    id: "d1",
    siteId: "s1",
    siteDomain: "exemple.fr",
    keyword: "chaussures de running",
    locationCode: 2250,
    languageCode: "fr",
    title: "Guide des chaussures",
    type: "ARTICLE",
    status: "DRAFT",
    sourceUrl: null,
    wordCount: 1250,
    lastVersion: null,
    createdAt: "2026-10-01T08:00:00.000Z",
    updatedAt: "2026-10-20T08:00:00.000Z",
    ...over,
  };
}

const A = doc({ id: "a", title: "Éco-conception", keyword: "écologie", updatedAt: "2026-10-10T00:00:00Z", wordCount: 300 });
const B = doc({ id: "b", title: "Zèbre", keyword: "animaux", type: "OPTIMIZED_PAGE", status: "VALIDATED", updatedAt: "2026-10-21T00:00:00Z", wordCount: 900 });
const C = doc({ id: "c", title: "", keyword: "aérer une pièce", status: "IN_REVIEW", updatedAt: "2026-10-15T00:00:00Z", wordCount: 50 });

describe("normalizeText", () => {
  it("retire accents et casse", () => {
    expect(normalizeText("  ÉCO   Conception ")).toBe("eco conception");
  });
});

describe("filterDocuments", () => {
  it("cherche sans tenir compte des accents, dans le titre et le mot-clé", () => {
    expect(filterDocuments([A, B, C], { ...EMPTY_DOCUMENT_FILTERS, query: "eco" }).map((d) => d.id)).toEqual(["a"]);
    expect(filterDocuments([A, B, C], { ...EMPTY_DOCUMENT_FILTERS, query: "AERER" }).map((d) => d.id)).toEqual(["c"]);
    expect(filterDocuments([A, B, C], { ...EMPTY_DOCUMENT_FILTERS, query: "animaux" }).map((d) => d.id)).toEqual(["b"]);
  });
  it("filtre par type et statut, et combine", () => {
    expect(filterDocuments([A, B, C], { query: "", type: "OPTIMIZED_PAGE", status: "all" }).map((d) => d.id)).toEqual(["b"]);
    expect(filterDocuments([A, B, C], { query: "", type: "all", status: "IN_REVIEW" }).map((d) => d.id)).toEqual(["c"]);
    expect(filterDocuments([A, B, C], { query: "zebre", type: "ARTICLE", status: "all" })).toEqual([]);
  });
  it("détecte les filtres actifs", () => {
    expect(hasActiveFilters(EMPTY_DOCUMENT_FILTERS)).toBe(false);
    expect(hasActiveFilters({ ...EMPTY_DOCUMENT_FILTERS, query: " x " })).toBe(true);
    expect(hasActiveFilters({ ...EMPTY_DOCUMENT_FILTERS, status: "DRAFT" })).toBe(true);
  });
});

describe("sortDocuments", () => {
  it("plus récent d'abord par défaut, sans modifier l'entrée", () => {
    const input = [A, B, C];
    expect(sortDocuments(input).map((d) => d.id)).toEqual(["b", "c", "a"]);
    expect(input.map((d) => d.id)).toEqual(["a", "b", "c"]);
  });
  it("autres tris", () => {
    expect(sortDocuments([A, B, C], "oldest").map((d) => d.id)).toEqual(["a", "c", "b"]);
    expect(sortDocuments([A, B, C], "words").map((d) => d.id)).toEqual(["b", "a", "c"]);
    expect(sortDocuments([A, B, C], "title").map((d) => d.id)).toEqual(["c", "a", "b"]);
  });
});

describe("libellés", () => {
  it("statut : libellé, symbole et ton", () => {
    expect(statusBadge("VALIDATED")).toMatchObject({ label: "Validé", symbol: "✓", tone: "ok" });
    expect(statusBadge("DRAFT").label).toBe("Brouillon");
    expect(statusBadge("IN_REVIEW").tone).toBe("warning");
  });
  it("titre de repli", () => {
    expect(documentDisplayTitle(C)).toBe("aérer une pièce");
    expect(documentDisplayTitle(doc({ title: " ", keyword: "" }))).toBe("Sans titre");
  });
  it("nombre de mots", () => {
    expect(wordCountText(1250).replace(/[  ]/g, " ")).toBe("1 250 mots");
    expect(wordCountText(1)).toBe("1 mot");
    expect(wordCountText(0)).toBe("0 mot");
    expect(wordCountText(Number.NaN)).toBe("0 mot");
  });
  it("origine et site supprimé", () => {
    expect(sourceText({ type: "ARTICLE", sourceUrl: null })).toBe("Mot-clé");
    expect(sourceText({ type: "OPTIMIZED_PAGE", sourceUrl: null })).toBe("Page existante");
    expect(sourceText({ type: "OPTIMIZED_PAGE", sourceUrl: "https://exemple.fr/a" })).toBe("https://exemple.fr/a");
    expect(deletedSiteNotice(doc({ siteId: null, siteDomain: "ancien.fr" }))).toBe("Site supprimé : ancien.fr");
    expect(deletedSiteNotice(A)).toBeNull();
  });
  it("lien du document", () => {
    expect(documentHref("s 1", "demo-doc-1")).toBe("/seo/s%201/redaction/demo-doc-1");
  });
});

describe("modifiedText", () => {
  const now = new Date("2026-10-22T12:00:00Z");
  it("dates relatives", () => {
    expect(modifiedText("2026-10-22T11:59:30Z", now)).toBe("Modifié à l'instant");
    expect(modifiedText("2026-10-22T11:15:00Z", now)).toBe("Modifié il y a 45 min");
    expect(modifiedText("2026-10-22T10:00:00Z", now)).toBe("Modifié il y a 2 h");
    expect(modifiedText("2026-10-21T08:00:00Z", now)).toBe("Modifié hier");
    expect(modifiedText("2026-10-19T08:00:00Z", now)).toBe("Modifié il y a 3 j");
  });
  it("date longue au-delà de 30 jours, et date invalide", () => {
    expect(modifiedText("2026-08-01T08:00:00Z", now)).toBe("Modifié le 1 août 2026");
    expect(modifiedText("nimporte quoi", now)).toBe("Modifié à une date inconnue");
  });
});

describe("validateCreateForm", () => {
  it("mot-clé obligatoire", () => {
    const r = validateCreateForm(EMPTY_CREATE_FORM);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.keyword).toBe("Indiquez le mot-clé cible.");
  });
  it("accepte un article minimal sans titre ni adresse", () => {
    const r = validateCreateForm({ ...EMPTY_CREATE_FORM, keyword: "  trail  " });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.request).toMatchObject({ keyword: "trail", type: "ARTICLE", languageCode: "fr" });
  });
  it("adresse source vérifiée pour une page, ignorée sinon", () => {
    const bad = validateCreateForm({ ...EMPTY_CREATE_FORM, keyword: "x", type: "OPTIMIZED_PAGE", sourceUrl: "ftp://a" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.errors.sourceUrl).toBe("L'adresse doit commencer par http:// ou https://.");
    const ignored = validateCreateForm({ ...EMPTY_CREATE_FORM, keyword: "x", type: "ARTICLE", sourceUrl: "ftp://a" });
    expect(ignored.ok).toBe(true);
    const good = validateCreateForm({ ...EMPTY_CREATE_FORM, keyword: "x", type: "OPTIMIZED_PAGE", sourceUrl: "https://a.fr/p" });
    expect(good.ok).toBe(true);
  });
  it("langue invalide", () => {
    const r = validateCreateForm({ ...EMPTY_CREATE_FORM, keyword: "x", languageCode: "!!" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.languageCode).toContain("langue");
  });
});
