import { describe, expect, it } from "vitest";
import {
  AVERTISSEMENT_CANNIBALISATION,
  communsNormalises,
  comparerTextes,
  indicationCannibalisation,
  jaccard,
  MOTS_MINIMUM_COMPARAISON,
  mots,
  normaliserTitre,
  SEUIL_MOTS_POSSIBLE,
  SEUIL_SHINGLES_FORT,
  SEUIL_SHINGLES_POSSIBLE,
  shingles,
} from "./similarite";

const phrase = (debut: number, n: number) => Array.from({ length: n }, (_, i) => `mot${debut + i}`).join(" ");

describe("mots, jaccard, shingles", () => {
  it("découpe en minuscules", () => {
    expect(mots("Assurance SANTÉ, Abidjan !")).toEqual(["assurance", "santé", "abidjan"]);
  });
  it("jaccard : cas limites", () => {
    expect(jaccard(new Set(), new Set())).toBe(0);
    expect(jaccard(new Set(["a"]), new Set())).toBe(0);
    expect(jaccard(new Set(["a", "b"]), new Set(["a", "b"]))).toBe(1);
    expect(jaccard(new Set(["a", "b", "c"]), new Set(["b", "c", "d"]))).toBeCloseTo(0.5);
  });
  it("shingles de 3 mots", () => {
    expect([...shingles(["a", "b", "c", "d"])]).toEqual(["a b c", "b c d"]);
    expect([...shingles(["a", "b"])]).toEqual(["a b"]);
    expect(shingles([]).size).toBe(0);
    expect([...shingles(["a", "b", "c"], 2)]).toEqual(["a b", "b c"]);
  });
});

describe("comparerTextes", () => {
  it("textes identiques", () => {
    const t = phrase(0, 40);
    const c = comparerTextes(t, t);
    expect(c).toMatchObject({ jaccardMots: 1, jaccardShingles: 1, motsA: 40, motsB: 40, motsCommuns: 40, simhashDistance: 0 });
  });
  it("textes disjoints", () => {
    const c = comparerTextes(phrase(0, 40), phrase(100, 40));
    expect(c.jaccardMots).toBe(0);
    expect(c.jaccardShingles).toBe(0);
    expect(c.motsCommuns).toBe(0);
    expect(c.simhashDistance).toBeGreaterThan(10);
  });
  it("recouvrement partiel, arrondi à 3 décimales", () => {
    const c = comparerTextes("un deux trois quatre", "un deux trois cinq");
    expect(c.jaccardMots).toBe(0.6);
    expect(c.jaccardShingles).toBe(0.333);
    expect(c.motsCommuns).toBe(3);
  });
  it("texte vide : simhash null", () => {
    const c = comparerTextes("", "bonjour le monde");
    expect(c.simhashDistance).toBeNull();
    expect(c.motsA).toBe(0);
    expect(c.jaccardMots).toBe(0);
  });
});

describe("normalisation des titres", () => {
  it("minuscules, sans accents, ponctuation compactée", () => {
    expect(normaliserTitre("  Assurance-Santé : Tarifs 2026 !  ")).toBe("assurance sante tarifs 2026");
    expect(normaliserTitre("ÉTÉ")).toBe("ete");
  });
  it("communsNormalises : intersection insensible à la casse, aux accents et à la ponctuation", () => {
    expect(communsNormalises(["Nos Tarifs !", "Autre", "nos tarifs"], ["nos tarifs", "X"])).toEqual(["Nos Tarifs !"]);
    expect(communsNormalises([], ["a"])).toEqual([]);
    expect(communsNormalises(["!!!"], ["???"])).toEqual([]);
  });
});

describe("indicationCannibalisation", () => {
  const base = { titresCommuns: false, h1Communs: 0, jaccardShingles: 0.05, jaccardMots: 0.1, motsA: 300, motsB: 300 };

  it("seuils nommés cohérents", () => {
    expect(SEUIL_SHINGLES_FORT).toBeGreaterThan(SEUIL_SHINGLES_POSSIBLE);
    expect(SEUIL_MOTS_POSSIBLE).toBeGreaterThan(0);
    expect(AVERTISSEMENT_CANNIBALISATION).toContain("Search Console");
  });
  it("FORT si même H1", () => {
    const r = indicationCannibalisation({ ...base, h1Communs: 1 });
    expect(r.niveau).toBe("FORT");
    expect(r.raisons.join(" ")).toContain("H1");
  });
  it("FORT si shingles >= 0,6", () => {
    expect(indicationCannibalisation({ ...base, jaccardShingles: SEUIL_SHINGLES_FORT }).niveau).toBe("FORT");
  });
  it("POSSIBLE si même title, shingles >= 0,3 ou mots >= 0,5", () => {
    expect(indicationCannibalisation({ ...base, titresCommuns: true }).niveau).toBe("POSSIBLE");
    expect(indicationCannibalisation({ ...base, jaccardShingles: SEUIL_SHINGLES_POSSIBLE }).niveau).toBe("POSSIBLE");
    expect(indicationCannibalisation({ ...base, jaccardMots: SEUIL_MOTS_POSSIBLE }).niveau).toBe("POSSIBLE");
  });
  it("FAIBLE sinon", () => {
    const r = indicationCannibalisation(base);
    expect(r.niveau).toBe("FAIBLE");
    expect(r.raisons.length).toBe(1);
  });
  it("texte trop court : FAIBLE avec raison dédiée", () => {
    const r = indicationCannibalisation({ ...base, motsA: MOTS_MINIMUM_COMPARAISON - 1, jaccardShingles: 0.9, jaccardMots: 0.9, titresCommuns: true });
    expect(r.niveau).toBe("FAIBLE");
    expect(r.raisons[0]).toContain("texte trop court pour juger");
  });
  it("même H1 reste FORT même sur des textes courts", () => {
    expect(indicationCannibalisation({ ...base, motsA: 5, motsB: 5, h1Communs: 1 }).niveau).toBe("FORT");
  });
});
