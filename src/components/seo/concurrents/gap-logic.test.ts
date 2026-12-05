import { describe, expect, it } from "vitest";
import type { GapDomainCoverage, GapRow } from "@/lib/seo/competitors-types";
import {
  GAP_ALMOST_EMPTY_THRESHOLD,
  addFreeDomain,
  buildGapColumnSpecs,
  coverageNotes,
  coverageSentence,
  filterGapRows,
  gapCoverageSentence,
  gapQueryString,
  normalizeQuery,
  parseDomainInput,
  serpFallbackReasonSentence,
  serpGapQueryString,
  serpGapSourceSentence,
  shouldOfferSerpFallback,
  toggleDomain,
  trackedSet,
  MAX_GAP_COMPETITORS_PICK,
} from "./gap-logic";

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

describe("écart par domaine et repli gratuit", () => {
  it("phrase de couverture : Labs par domaine, relevés, ancien format", () => {
    expect(gapCoverageSentence({ returned: 184, limit: 500, total: null, source: "labs", coverage: [] })).toBe(
      "184 mots-clés comparés : jusqu'à 500 mots-clés classés par domaine (les plus recherchés)",
    );
    expect(gapCoverageSentence({ returned: 1, limit: 15, total: 15, source: "releves" })).toBe("1 mot-clé suivi comparé sur 15 relevés");
    expect(gapCoverageSentence({ returned: 3, limit: 500, total: 2000 })).toBe(coverageSentence(3, 500, 2000));
  });

  it("remarques : domaines inconnus de Labs, listes coupées", () => {
    expect(coverageNotes(undefined)).toEqual([]);
    const notes = coverageNotes([
      { domain: "site.ci", returned: 0, total: 0, truncated: false },
      { domain: "rival.com", returned: 500, total: 1200, truncated: true },
      { domain: "petit.com", returned: 12, total: 12, truncated: false },
    ]);
    expect(notes).toHaveLength(2);
    expect(notes[0]).toContain("aucun mot-clé classé pour site.ci");
    expect(notes[1]).toContain("rival.com");
    expect(notes[1]).toContain("1\u202f200");
  });

  it("le repli gratuit n'est proposé que si l'écart Labs est impossible, en échec ou vide", () => {
    const data = (rows: number) => ({ rows: Array.from({ length: rows }, (_, i) => row(`m${i}`, [])) }) as never;
    expect(shouldOfferSerpFallback(null, null)).toBe(false);
    expect(shouldOfferSerpFallback(null, "DataForSEO a refusé le paramètre « limit »")).toBe(true);
    expect(shouldOfferSerpFallback({ status: "unsupported_location", data: null }, null)).toBe(true);
    expect(shouldOfferSerpFallback({ status: "ready", data: data(0) }, null)).toBe(true);
    expect(shouldOfferSerpFallback({ status: "ready", data: data(25) }, null)).toBe(false);
    expect(shouldOfferSerpFallback({ status: "needs_call", data: null }, null)).toBe(false);
    // Plafond atteint ou identifiants absents, sans données : c'est là que le repli sert le plus.
    expect(shouldOfferSerpFallback({ status: "cap_reached", data: null }, null)).toBe(true);
    expect(shouldOfferSerpFallback({ status: "not_configured", data: null }, null)).toBe(true);
    // Avec des données (même anciennes) non vides, l'écart Labs reste affiché seul.
    expect(shouldOfferSerpFallback({ status: "cap_reached", data: data(25) }, null)).toBe(false);
    expect(shouldOfferSerpFallback({ status: "not_configured", data: data(25) }, null)).toBe(false);
  });

  it("le repli gratuit est aussi proposé quand l'écart Labs est presque vide (moins de 10 mots-clés)", () => {
    const data = (rows: number, coverage?: GapDomainCoverage[]) => ({ site: "site.ci", rows: Array.from({ length: rows }, (_, i) => row(`m${i}`, [])), coverage }) as never;
    expect(GAP_ALMOST_EMPTY_THRESHOLD).toBe(10);
    for (const [count, expected] of [[0, true], [1, true], [9, true], [10, false]] as const) {
      expect(shouldOfferSerpFallback({ status: "ready", data: data(count) }, null)).toBe(expected);
    }
    // Site inconnu de Labs : proposé même avec plus de 10 mots-clés.
    const unknownSite = [
      { domain: "site.ci", returned: 0, total: 0, truncated: false },
      { domain: "rival.com", returned: 300, total: 300, truncated: false },
    ];
    expect(shouldOfferSerpFallback({ status: "ready", data: data(40, unknownSite) }, null)).toBe(true);
    // Un concurrent inconnu seul ne suffit pas.
    const unknownRival = [
      { domain: "site.ci", returned: 200, total: 200, truncated: false },
      { domain: "rival.com", returned: 0, total: 0, truncated: false },
    ];
    expect(shouldOfferSerpFallback({ status: "ready", data: data(40, unknownRival) }, null)).toBe(false);
  });

  it("phrase d'explication : seulement pour un écart presque vide", () => {
    const data = (rows: number) => ({ site: "site.ci", rows: Array.from({ length: rows }, (_, i) => row(`m${i}`, [])) }) as never;
    expect(serpFallbackReasonSentence({ data: data(1) })).toMatch(/peu de données.*gratuite/);
    expect(serpFallbackReasonSentence({ data: data(50) })).toBe("");
    expect(serpFallbackReasonSentence({ data: null })).toBe("");
    expect(serpFallbackReasonSentence(null)).toBe("");
  });

  it("adresse et phrase de source du repli", () => {
    expect(serpGapQueryString(["a.com", "b.com"])).toBe("concurrents=a.com%2Cb.com");
    expect(serpGapSourceSentence({ latestWeek: "2026-11-30", device: "mobile", depth: 100 })).toBe(
      "Relevés de la semaine du 30 novembre 2026 (mobile), positions lues jusqu'à la 100e.",
    );
    expect(serpGapSourceSentence({ latestWeek: null, device: "desktop", depth: 20 })).toBe("Derniers relevés (ordinateur), positions lues jusqu'à la 20e.");
  });
});
