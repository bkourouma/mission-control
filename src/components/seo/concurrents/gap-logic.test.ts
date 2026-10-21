import { describe, expect, it } from "vitest";
import type { GapRow } from "@/lib/seo/competitors-types";
import { addFreeDomain, buildGapColumnSpecs, coverageSentence, filterGapRows, gapQueryString, normalizeQuery, parseDomainInput, toggleDomain, trackedSet, MAX_GAP_COMPETITORS_PICK } from "./gap-logic";

const row = (keyword: string, categories: GapRow["categories"]): GapRow => ({ keyword, volume: 10, difficulty: 20, intent: null, cpc: null, positions: {}, categories });

describe("normalizeQuery / trackedSet", () => {
  it("minuscules et espaces normalisés", () => {
    expect(normalizeQuery("  Agence   SEO ")).toBe("agence seo");
  });
  it("ensemble normalisé sans vides", () => {
    const set = trackedSet(["Agence SEO", "  ", "devis  web"]);
    expect(set.has(normalizeQuery("agence  seo"))).toBe(true);
    expect(set.has("devis web")).toBe(true);
    expect(set.size).toBe(2);
  });
});

describe("parseDomainInput", () => {
  it("normalise une adresse complète", () => {
    expect(parseDomainInput(" https://www.Exemple.com/page?x=1 ")).toBe("exemple.com");
    expect(parseDomainInput("blog.exemple.fr")).toBe("blog.exemple.fr");
  });
  it("refuse ce qui n'est pas un hôte", () => {
    expect(parseDomainInput("")).toBeNull();
    expect(parseDomainInput("exemple")).toBeNull();
    expect(parseDomainInput("deux mots.com")).toBeNull();
    expect(parseDomainInput("a@b.com")).toBeNull();
    expect(parseDomainInput("exemple.c")).toBeNull();
    expect(parseDomainInput("-x-.com")).toBeNull();
    expect(parseDomainInput("exemple.com:8080")).toBeNull();
  });
});

describe("toggleDomain / addFreeDomain", () => {
  it("ajoute puis retire", () => {
    const a = toggleDomain([], "a.com");
    expect(a.list).toEqual(["a.com"]);
    expect(toggleDomain(a.list, "a.com").list).toEqual([]);
  });
  it("refuse au-delà du maximum (5 par défaut, soit 6 domaines avec le site)", () => {
    expect(MAX_GAP_COMPETITORS_PICK).toBe(5);
    const four = ["a.com", "b.com", "c.com", "d.com"];
    expect(toggleDomain(four, "e.com").list).toHaveLength(5);
    const full = [...four, "e.com"];
    const r = toggleDomain(full, "f.com");
    expect(r.list).toEqual(full);
    expect(r.error).toMatch(/5 concurrents/);
    expect(toggleDomain(full, "a.com").list).toHaveLength(4);
  });
  it("saisie libre : valide, doublon, site, invalide", () => {
    expect(addFreeDomain([], "https://www.X.com/", "site.com").list).toEqual(["x.com"]);
    expect(addFreeDomain(["x.com"], "x.com", "site.com").error).toBeDefined();
    expect(addFreeDomain([], "www.site.com", "site.com").error).toMatch(/votre site/);
    expect(addFreeDomain([], "nimporte quoi", "site.com").error).toBeDefined();
    expect(addFreeDomain(["a.com", "b.com", "c.com", "d.com"], "e.com", "site.com").error).toBeUndefined();
    expect(addFreeDomain(["a.com", "b.com", "c.com", "d.com", "e.com"], "f.com", "site.com").error).toMatch(/5 concurrents/);
  });
});

describe("buildGapColumnSpecs à 6 domaines", () => {
  it("une colonne de position par domaine, le site d'abord", () => {
    const specs = buildGapColumnSpecs("site.com", ["a.com", "b.com", "c.com", "d.com", "e.com"]);
    const positions = specs.filter((s) => s.kind === "position");
    expect(positions.map((s) => s.domain)).toEqual(["site.com", "a.com", "b.com", "c.com", "d.com", "e.com"]);
    expect(positions.filter((s) => s.isSite)).toHaveLength(1);
  });
});

describe("gapQueryString", () => {
  it("concurrents séparés par des virgules et limite", () => {
    expect(gapQueryString(["a.com", "b.com"], 500)).toBe("concurrents=a.com%2Cb.com&limite=500");
  });
});

describe("filterGapRows", () => {
  const rows = [row("un", ["shared"]), row("deux", ["missing", "untapped"]), row("trois", [])];
  it("« all » garde tout", () => {
    expect(filterGapRows(rows, "all")).toHaveLength(3);
  });
  it("filtre par catégorie (non exclusives)", () => {
    expect(filterGapRows(rows, "untapped").map((r) => r.keyword)).toEqual(["deux"]);
    expect(filterGapRows(rows, "unique")).toEqual([]);
  });
});

describe("buildGapColumnSpecs", () => {
  it("site en premier puis un concurrent par colonne", () => {
    const specs = buildGapColumnSpecs("site.com", ["a.com", "b.com"]);
    expect(specs.map((s) => s.key)).toEqual(["keyword", "volume", "difficulty", "intent", "pos:site.com", "pos:a.com", "pos:b.com", "categories"]);
    expect(specs.find((s) => s.key === "pos:site.com")?.isSite).toBe(true);
  });
});

describe("coverageSentence", () => {
  it("utilise le total Labs s'il est connu", () => {
    expect(coverageSentence(500, 500, 18240)).toMatch(/^500 mots-clés sur 18\s240 \(les plus recherchés\)$/);
  });
  it("sinon la taille demandée", () => {
    expect(coverageSentence(200, 200, null)).toBe("200 mots-clés sur 200 (les plus recherchés)");
    expect(coverageSentence(1, 200, null)).toBe("1 mot-clé sur 200 (les plus recherchés)");
  });
});
