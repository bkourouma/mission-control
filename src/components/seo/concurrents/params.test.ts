import { describe, expect, it } from "vitest";
import { buildConcurrentsQuery, concurrentsHref, DEFAULT_PARAMS, normalizeDomainParam, parseConcurrentsParams } from "./params";

describe("parseConcurrentsParams", () => {
  it("donne les défauts sans paramètre", () => {
    expect(parseConcurrentsParams({})).toEqual(DEFAULT_PARAMS);
    expect(parseConcurrentsParams(undefined)).toEqual(DEFAULT_PARAMS);
  });
  it("lit des valeurs valides", () => {
    const p = parseConcurrentsParams({ vue: "variations", appareil: "desktop", semaines: "26", fenetre: "90", domaine: "Exemple.com", generiques: "1" });
    expect(p).toEqual({ vue: "variations", appareil: "desktop", semaines: 26, fenetre: 90, domaine: "exemple.com", generiques: true });
  });
  it("retombe sur les défauts pour des valeurs invalides", () => {
    const p = parseConcurrentsParams({ vue: "x", appareil: "tablette", semaines: "13", fenetre: "5", domaine: "pas un domaine", generiques: "oui" });
    expect(p).toEqual(DEFAULT_PARAMS);
  });
  it("reconnaît la vue Historique, sans réglage particulier dans l'adresse", () => {
    expect(parseConcurrentsParams({ vue: "historique" }).vue).toBe("historique");
    expect(buildConcurrentsQuery({ ...DEFAULT_PARAMS, vue: "historique", domaine: "a.com", semaines: 26 })).toBe("vue=historique");
    expect(concurrentsHref("s1", DEFAULT_PARAMS, { vue: "historique" })).toBe("/seo/s1/concurrents?vue=historique");
  });
  it("reconnaît la vue Nouvelles pages, sans réglage particulier dans l'adresse", () => {
    expect(parseConcurrentsParams({ vue: "pages" }).vue).toBe("pages");
    expect(buildConcurrentsQuery({ ...DEFAULT_PARAMS, vue: "pages", domaine: "a.com", generiques: true })).toBe("vue=pages");
    expect(concurrentsHref("s1", DEFAULT_PARAMS, { vue: "pages" })).toBe("/seo/s1/concurrents?vue=pages");
  });
  it("prend la première valeur d'une liste et accepte URLSearchParams", () => {
    expect(parseConcurrentsParams({ vue: ["decouverte", "ecart"] }).vue).toBe("decouverte");
    expect(parseConcurrentsParams(new URLSearchParams("vue=ecart&semaines=8")).vue).toBe("ecart");
  });
});

describe("normalizeDomainParam", () => {
  it("normalise", () => {
    expect(normalizeDomainParam("https://www.Exemple.com/page?x=1")).toBe("exemple.com");
    expect(normalizeDomainParam("a b")).toBeNull();
    expect(normalizeDomainParam("localhost")).toBeNull();
    expect(normalizeDomainParam("<script>.com")).toBeNull();
  });
});

describe("buildConcurrentsQuery", () => {
  it("retire les valeurs par défaut", () => {
    expect(buildConcurrentsQuery(DEFAULT_PARAMS)).toBe("");
    expect(buildConcurrentsQuery({ ...DEFAULT_PARAMS, semaines: 12, fenetre: 30 })).toBe("");
  });
  it("garde les valeurs utiles à la vue", () => {
    expect(buildConcurrentsQuery({ ...DEFAULT_PARAMS, vue: "variations", fenetre: 90, domaine: "a.com", appareil: "desktop" })).toBe("vue=variations&appareil=desktop&fenetre=90&domaine=a.com");
    expect(buildConcurrentsQuery({ ...DEFAULT_PARAMS, semaines: 26 })).toBe("semaines=26");
  });
  it("omet les réglages sans objet", () => {
    expect(buildConcurrentsQuery({ ...DEFAULT_PARAMS, vue: "decouverte", semaines: 52, domaine: "a.com" })).toBe("vue=decouverte");
    expect(buildConcurrentsQuery({ ...DEFAULT_PARAMS, vue: "decouverte", generiques: true })).toBe("vue=decouverte&generiques=1");
  });
});

describe("concurrentsHref", () => {
  it("applique les modifications", () => {
    expect(concurrentsHref("s1", DEFAULT_PARAMS)).toBe("/seo/s1/concurrents");
    expect(concurrentsHref("s1", DEFAULT_PARAMS, { vue: "decouverte", generiques: true })).toBe("/seo/s1/concurrents?vue=decouverte&generiques=1");
  });
});
