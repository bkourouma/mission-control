import { describe, expect, it } from "vitest";
import { SERP_LIVE_COST_PER_PAGE_USD } from "@/lib/seo/keywords-research/cost";
import { SERP_PAGES_MAX, buildOriginalityQuote, checkOriginalityQuote, serpCostUsd, withParaphraseCost, type OriginalityQuoteInfo } from "./quote";

const full = (over: Partial<OriginalityQuoteInfo> = {}): OriginalityQuoteInfo => ({
  pagesToRead: 10,
  serpCached: false,
  estimatedCostUsd: SERP_LIVE_COST_PER_PAGE_USD,
  siteDocuments: 3,
  mode: "full",
  message: null,
  ...over,
});
const siteOnly = (siteDocuments: number) => buildOriginalityQuote({ serpCachedRows: null, serpConfigured: false, siteDocuments });

describe("buildOriginalityQuote", () => {
  it("cache frais : coût 0, mode complet, même sans identifiants", () => {
    expect(buildOriginalityQuote({ serpCachedRows: 8, serpConfigured: false, siteDocuments: 2 })).toEqual({
      pagesToRead: 8, serpCached: true, estimatedCostUsd: 0, siteDocuments: 2, mode: "full", message: null,
    });
  });
  it("configuré sans cache : relevé direct estimé", () => {
    expect(buildOriginalityQuote({ serpCachedRows: null, serpConfigured: true, siteDocuments: 0 })).toEqual({
      pagesToRead: SERP_PAGES_MAX, serpCached: false, estimatedCostUsd: SERP_LIVE_COST_PER_PAGE_USD, siteDocuments: 0, mode: "full", message: null,
    });
  });
  it("ni cache ni identifiants : site seul, avec message", () => {
    const q = siteOnly(4);
    expect(q).toMatchObject({ pagesToRead: 0, serpCached: false, estimatedCostUsd: 0, siteDocuments: 4, mode: "site_only" });
    expect(q.message).toContain("uniquement avec les autres textes");
  });
});

describe("checkOriginalityQuote", () => {
  it("site seul sans autre texte : 503", () => {
    expect(checkOriginalityQuote({ quote: siteOnly(0), remainingUsd: 10 })).toMatchObject({ code: "not_configured", status: 503 });
  });
  it("site seul avec des textes : aucun obstacle", () => {
    expect(checkOriginalityQuote({ quote: siteOnly(2), remainingUsd: 0 })).toBeNull();
  });
  it("plafond insuffisant : 402 avec montants", () => {
    const b = checkOriginalityQuote({ quote: full({ estimatedCostUsd: 0.5 }), remainingUsd: 0.2 });
    expect(b).toMatchObject({ code: "cap_reached", status: 402 });
    expect(b?.message).toContain("0,50 $");
    expect(b?.message).toContain("0,20 $");
  });
  it("reste inconnu ou coût nul : pas de 402", () => {
    expect(checkOriginalityQuote({ quote: full(), remainingUsd: null })).toBeNull();
    expect(checkOriginalityQuote({ quote: full({ estimatedCostUsd: 0, serpCached: true }), remainingUsd: 0 })).toBeNull();
  });
  it("coût égal au reste : toléré", () => {
    expect(checkOriginalityQuote({ quote: full({ estimatedCostUsd: 0.5 }), remainingUsd: 0.5 })).toBeNull();
  });
  it("cache frais : coût 0 même non configuré, donc aucun obstacle", () => {
    const quote = buildOriginalityQuote({ serpCachedRows: 6, serpConfigured: false, siteDocuments: 0 });
    expect(checkOriginalityQuote({ quote, remainingUsd: 0, maxCostUsd: 0 })).toBeNull();
  });
  it("coût changé : 409 ; égalité exacte tolérée ; NaN refusé", () => {
    const quote = full({ estimatedCostUsd: 0.5 });
    expect(checkOriginalityQuote({ quote, remainingUsd: null, maxCostUsd: 0.4 })).toMatchObject({ code: "cost_changed", status: 409 });
    expect(checkOriginalityQuote({ quote, remainingUsd: null, maxCostUsd: 0.5 })).toBeNull();
    expect(checkOriginalityQuote({ quote, remainingUsd: null, maxCostUsd: 1 })).toBeNull();
    const nan = checkOriginalityQuote({ quote, remainingUsd: null, maxCostUsd: Number.NaN });
    expect(nan).toMatchObject({ code: "cost_changed", status: 409 });
    expect(nan?.message).toContain("montant inconnu");
  });
  it("ordre des obstacles : 503 avant 402 avant 409", () => {
    expect(checkOriginalityQuote({ quote: siteOnly(0), remainingUsd: 0, maxCostUsd: -1 })?.code).toBe("not_configured");
    expect(checkOriginalityQuote({ quote: full({ estimatedCostUsd: 0.5 }), remainingUsd: 0.1, maxCostUsd: 0.1 })?.code).toBe("cap_reached");
    expect(checkOriginalityQuote({ quote: full({ estimatedCostUsd: 0.5 }), remainingUsd: 1, maxCostUsd: 0.1 })?.code).toBe("cost_changed");
  });
});

describe("part IA du devis", () => {
  it("withParaphraseCost : disponible, le total est la part SERP + la part IA", () => {
    const out = withParaphraseCost(full(), { available: true, aiCostUsd: 0.03 });
    expect(out.aiCostUsd).toBe(0.03);
    expect(out.estimatedCostUsd).toBeCloseTo(SERP_LIVE_COST_PER_PAGE_USD + 0.03, 9);
    expect(serpCostUsd(out)).toBeCloseTo(SERP_LIVE_COST_PER_PAGE_USD, 9);
    expect(out.message).toBeNull();
  });
  it("withParaphraseCost : indisponible, message ajouté (séparé par un espace), aucun coût, aucune clé aiCostUsd", () => {
    const base = withParaphraseCost(full({ message: "Mode." }), { available: false, message: "IA absente." });
    expect(base.message).toBe("Mode. IA absente.");
    expect(base.estimatedCostUsd).toBe(SERP_LIVE_COST_PER_PAGE_USD);
    expect("aiCostUsd" in base).toBe(false);
    expect(withParaphraseCost(full(), { available: false, message: "IA absente." }).message).toBe("IA absente.");
  });
  it("withParaphraseCost ne modifie pas le devis d'origine", () => {
    const q = full();
    withParaphraseCost(q, { available: true, aiCostUsd: 0.1 });
    expect(q.estimatedCostUsd).toBe(SERP_LIVE_COST_PER_PAGE_USD);
    expect(q.aiCostUsd).toBeUndefined();
  });
  it("cap_reached ne regarde que la part SERP : une grosse part IA ne déclenche pas le 402", () => {
    const quote = full({ estimatedCostUsd: SERP_LIVE_COST_PER_PAGE_USD + 0.5, aiCostUsd: 0.5 });
    expect(checkOriginalityQuote({ quote, remainingUsd: SERP_LIVE_COST_PER_PAGE_USD })).toBeNull();
    const b = checkOriginalityQuote({ quote, remainingUsd: 0.001 });
    expect(b).toMatchObject({ code: "cap_reached", status: 402 });
    expect(b?.message).toContain("0,00 $");
  });
  it("cache SERP + IA seule : coût SERP nul, jamais de 402 même avec un reste nul", () => {
    const quote = full({ serpCached: true, estimatedCostUsd: 0.04, aiCostUsd: 0.04 });
    expect(checkOriginalityQuote({ quote, remainingUsd: 0 })).toBeNull();
  });
  it("cost_changed se juge sur le total (part IA comprise)", () => {
    const quote = full({ estimatedCostUsd: SERP_LIVE_COST_PER_PAGE_USD + 0.05, aiCostUsd: 0.05 });
    expect(checkOriginalityQuote({ quote, remainingUsd: null, maxCostUsd: SERP_LIVE_COST_PER_PAGE_USD })).toMatchObject({ code: "cost_changed", status: 409 });
    expect(checkOriginalityQuote({ quote, remainingUsd: null, maxCostUsd: SERP_LIVE_COST_PER_PAGE_USD + 0.05 })).toBeNull();
  });
});
