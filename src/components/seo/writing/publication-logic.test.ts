import { describe, expect, it } from "vitest";
import type { WritingDocumentDto } from "@/lib/seo/writing/types";
import {
  alreadyPublishedNotice,
  formatStructuredData,
  publicationFieldsOf,
  publicationPatch,
  samePublication,
  seoTextMessage,
  seoTextState,
  slugPreview,
  sortFindings,
  sourceError,
  structuredDataTypes,
  validSources,
  type PublicationFields,
} from "./publication-logic";

const EMPTY: PublicationFields = { seoTitle: "", metaDescription: "", slug: "", authorName: "", authorBio: "", sources: [] };

describe("publicationFieldsOf", () => {
  it("document antérieur (champs absents ou nuls) : chaînes vides et liste vide", () => {
    expect(publicationFieldsOf({} as WritingDocumentDto)).toEqual(EMPTY);
    expect(publicationFieldsOf({ seoTitle: null, slug: null, authorName: null, authorBio: null, metaDescription: null, sources: undefined } as unknown as WritingDocumentDto)).toEqual(EMPTY);
  });
  it("reprend les valeurs et copie les sources", () => {
    const sources = [{ titre: "INS", url: "https://ins.ci" }];
    const f = publicationFieldsOf({ seoTitle: "T", metaDescription: "D", slug: "s", authorName: "A", authorBio: "B", sources } as WritingDocumentDto);
    expect(f).toEqual({ seoTitle: "T", metaDescription: "D", slug: "s", authorName: "A", authorBio: "B", sources });
    expect(f.sources).not.toBe(sources);
  });
});

describe("samePublication", () => {
  it("égalité profonde et différences par champ", () => {
    const a = { ...EMPTY, sources: [{ titre: "a", url: "https://a.ci" }] };
    expect(samePublication(a, { ...a, sources: [{ titre: "a", url: "https://a.ci" }] })).toBe(true);
    expect(samePublication(a, { ...a, sources: [{ titre: "b", url: "https://a.ci" }] })).toBe(false);
    expect(samePublication(a, { ...a, sources: [] })).toBe(false);
    expect(samePublication(EMPTY, { ...EMPTY, slug: "x" })).toBe(false);
    expect(samePublication(EMPTY, { ...EMPTY, authorBio: "x" })).toBe(false);
  });
});

describe("publicationPatch", () => {
  it("coupe les chaînes et garde les vides (effacement)", () => {
    const p = publicationPatch({ ...EMPTY, seoTitle: "  Titre  ", authorName: "  " });
    expect(p).toMatchObject({ seoTitle: "Titre", metaDescription: "", authorName: "", authorBio: "", sources: [] });
  });
  it("slug valide envoyé (vide = effacer), invalide omis", () => {
    expect(publicationPatch({ ...EMPTY, slug: " mon-slug " }).slug).toBe("mon-slug");
    expect("slug" in publicationPatch({ ...EMPTY, slug: "Mon Slug" })).toBe(false);
    expect(publicationPatch({ ...EMPTY, slug: "  " }).slug).toBe("");
  });
  it("sources : invalides et lignes vides ignorées, titre coupé", () => {
    const p = publicationPatch({
      ...EMPTY,
      sources: [
        { titre: " INS ", url: " https://ins.ci/x " },
        { titre: "", url: "" },
        { titre: "Mauvaise", url: "javascript:alert(1)" },
        { titre: "Sans adresse", url: "" },
        { titre: "x".repeat(400), url: "http://a.ci" },
      ],
    });
    expect(p.sources).toEqual([
      { titre: "INS", url: "https://ins.ci/x" },
      { titre: "x".repeat(300), url: "http://a.ci" },
    ]);
  });
  it("borne le nombre de sources", () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ titre: `s${i}`, url: `https://a.ci/${i}` }));
    expect(validSources(many)).toHaveLength(30);
  });
});

describe("aides", () => {
  it("sourceError", () => {
    expect(sourceError({ titre: "", url: "" })).toBeNull();
    expect(sourceError({ titre: "a", url: "" })).toContain("Indiquez");
    expect(sourceError({ titre: "a", url: "ftp://x" })).toContain("http");
    expect(sourceError({ titre: "a", url: "https://x.ci" })).toBeNull();
  });
  it("longueur du titre SEO et de la description", () => {
    expect(seoTextState("title", "")).toEqual({ count: 0, status: "empty" });
    expect(seoTextState("title", "a".repeat(10)).status).toBe("short");
    expect(seoTextState("title", "a".repeat(50)).status).toBe("ok");
    expect(seoTextState("description", "a".repeat(170)).status).toBe("long");
    expect(seoTextMessage("long", 170)).toContain("trop long");
  });
  it("aperçu du slug", () => {
    expect(slugPreview("mon-slug")).toBe("/mon-slug");
    expect(slugPreview(" ")).toBe("");
  });
  it("données structurées : format, types, tri des constats", () => {
    const json = JSON.stringify([{ "@type": "Article" }, { "@type": "FAQPage" }, { "@type": "Article" }]);
    expect(structuredDataTypes(json)).toEqual(["Article", "FAQPage"]);
    expect(structuredDataTypes("pas du json")).toEqual([]);
    expect(structuredDataTypes(null)).toEqual([]);
    expect(formatStructuredData(json)).toContain('\n  {');
    expect(formatStructuredData("brut")).toBe("brut");
    expect(formatStructuredData(null)).toBe("");
    const sorted = sortFindings([
      { severity: "warning" as const, message: "w" },
      { severity: "error" as const, message: "e" },
    ]);
    expect(sorted.map((f) => f.message)).toEqual(["e", "w"]);
  });
});

describe("alreadyPublishedNotice", () => {
  it("article déjà publié avec adresse connue : message clair et lien", () => {
    expect(alreadyPublishedNotice({ error: "x", code: "ALREADY_LIVE", liveUrl: "https://site.test/article" })).toEqual({
      message: "Cet article est déjà publié.",
      linkLabel: "Voir l'article en ligne",
      url: "https://site.test/article",
    });
  });
  it("adresse inconnue ou non http : pas de lien", () => {
    expect(alreadyPublishedNotice({ code: "ALREADY_LIVE" })?.url).toBeNull();
    expect(alreadyPublishedNotice({ code: "ALREADY_LIVE", liveUrl: "javascript:alert(1)" })?.url).toBeNull();
  });
  it("autre erreur ou réponse illisible : null", () => {
    expect(alreadyPublishedNotice({ code: "POST_GONE" })).toBeNull();
    expect(alreadyPublishedNotice(null)).toBeNull();
    expect(alreadyPublishedNotice("ALREADY_LIVE")).toBeNull();
  });
});
