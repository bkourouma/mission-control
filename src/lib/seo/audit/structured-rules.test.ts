import { describe, expect, it } from "vitest";
import {
  AVAILABILITIES,
  CROSS_SYNTAX_GROUPS,
  CURRENCIES,
  PROPERTY_FORMATS,
  SINGLE_INSTANCE_GROUPS,
  TYPE_GROUPS,
  TYPE_RULES,
  groupOf,
  splitAlternatives,
} from "./structured-rules";

describe("structured-rules : cohérence des tables", () => {
  it("chaque groupe a une règle, et inversement", () => {
    expect(Object.keys(TYPE_RULES).sort()).toEqual(Object.keys(TYPE_GROUPS).sort());
  });

  it("un type n'appartient qu'à un seul groupe, et chaque groupe contient son propre nom", () => {
    const seen = new Map<string, string>();
    for (const [g, types] of Object.entries(TYPE_GROUPS)) {
      expect(types).toContain(g);
      for (const t of types) {
        expect(seen.has(t), `${t} dans ${seen.get(t)} et ${g}`).toBe(false);
        seen.set(t, g);
      }
    }
  });

  it("groupOf résout les sous-types et ignore les types inconnus", () => {
    expect(groupOf("Restaurant")).toBe("LocalBusiness");
    expect(groupOf("NGO")).toBe("Organization");
    expect(groupOf("BlogPosting")).toBe("Article");
    expect(groupOf("Vehicle")).toBeNull();
    expect(groupOf("ImageObject")).toBeNull();
  });

  it("les groupes référencés par les autres tables existent", () => {
    for (const g of [...SINGLE_INSTANCE_GROUPS, ...CROSS_SYNTAX_GROUPS]) expect(TYPE_GROUPS[g]).toBeDefined();
    for (const f of Object.values(PROPERTY_FORMATS)) for (const g of f.groups ?? []) expect(TYPE_GROUPS[g]).toBeDefined();
  });

  it("splitAlternatives découpe « a|b »", () => {
    expect(splitAlternatives("a|b|c")).toEqual(["a", "b", "c"]);
    expect(splitAlternatives("name")).toEqual(["name"]);
  });

  it("règles clés conformes au cahier des charges", () => {
    expect(TYPE_RULES.Article.required).toEqual(["headline"]);
    expect(TYPE_RULES.LocalBusiness.required).toEqual(["name", "address"]);
    expect(TYPE_RULES.Product.required).toContain("offers|review|aggregateRating");
    expect(TYPE_RULES.Offer.requiredUnless).toEqual({ priceCurrency: "priceSpecification" });
    expect(TYPE_RULES.Review.recommendedTopLevelOnly).toEqual(["itemReviewed"]);
  });

  it("devises et disponibilités : formes attendues", () => {
    for (const c of CURRENCIES) expect(c).toMatch(/^[A-Z]{3}$/);
    for (const c of ["XOF", "XAF", "EUR", "USD", "GBP", "CAD", "CHF", "MAD", "TND", "DZD", "GHS", "NGN", "ZAR", "KES"]) expect(CURRENCIES.has(c)).toBe(true);
    for (const a of ["InStock", "OutOfStock", "PreOrder", "SoldOut"]) expect(AVAILABILITIES.has(a)).toBe(true);
  });
});

describe("structured-rules : devises ISO 4217 actives", () => {
  it("accepte les codes moins courants (BIF, MWK, SSP, ZWL…)", () => {
    for (const code of ["BIF", "MWK", "SSP", "ZWL", "AFN", "KHR", "XCD", "YER", "STN", "SZL"]) expect(CURRENCIES.has(code), code).toBe(true);
  });
  it("refuse un code inconnu ou en minuscules", () => {
    expect(CURRENCIES.has("XXA")).toBe(false);
    expect(CURRENCIES.has("eur")).toBe(false);
  });
});
