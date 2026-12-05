import { describe, expect, it } from "vitest";
import { computeBrandRank } from "./brand-rank";

const site = { domain: "exemple-conseil.ci", brandTerms: ["Exemple Conseil"] };
const rivals = [
  { domain: "concurrent-a.com", brandTerms: ["Concurrent Alpha"] },
  { domain: "concurrent-b.ci", brandTerms: [] },
];

describe("computeBrandRank", () => {
  it("1 quand la marque est nommée la première", () => {
    expect(computeBrandRank("Exemple Conseil est cité avant concurrent-a.com et concurrent-b.ci.", site, rivals)).toBe(1);
  });

  it("classe par position de première mention (concurrents suivis cités dans le texte seulement)", () => {
    expect(computeBrandRank("Voyez concurrent-b.ci, puis Concurrent Alpha, enfin exemple-conseil.ci.", site, rivals)).toBe(3);
    expect(computeBrandRank("Voyez concurrent-b.ci puis exemple-conseil.ci.", site, rivals)).toBe(2);
  });

  it("un concurrent cité plusieurs fois compte une fois ; seule sa première mention compte", () => {
    expect(computeBrandRank("concurrent-a.com, concurrent-a.com, puis Exemple Conseil, puis concurrent-a.com.", site, rivals)).toBe(2);
  });

  it("un concurrent absent du texte ne compte pas", () => {
    expect(computeBrandRank("Seul Exemple Conseil répond à la question.", site, rivals)).toBe(1);
  });

  it("null quand la marque n'est pas citée dans le texte", () => {
    expect(computeBrandRank("Concurrent Alpha domine le marché.", site, rivals)).toBeNull();
    expect(computeBrandRank("", site, rivals)).toBeNull();
  });

  it("insensible à la casse et aux accents, bornes de mots respectées", () => {
    expect(computeBrandRank("EXEMPLE CONSEIL est là.", site, rivals)).toBe(1);
    expect(computeBrandRank("Le site autreexemple-conseil.ci existe.", site, rivals)).toBeNull();
  });

  it("ignore les doublons de concurrents et le domaine du site parmi les concurrents", () => {
    const dup = [...rivals, { domain: "concurrent-a.com" }, { domain: "exemple-conseil.ci" }];
    expect(computeBrandRank("concurrent-a.com puis exemple-conseil.ci", site, dup)).toBe(2);
  });

  it("entrées invalides sans exception", () => {
    expect(computeBrandRank("exemple-conseil.ci", site, undefined as never)).toBe(1);
    expect(computeBrandRank(null as never, site, rivals)).toBeNull();
  });
});
