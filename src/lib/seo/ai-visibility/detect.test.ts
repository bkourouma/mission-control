import { describe, expect, it } from "vitest";
import { findInSources, findInText, firstMentionIndex, mentionKind } from "./detect";
import type { VisibilitySource } from "./types";

const src = (host: string, rank: number): VisibilitySource => ({ url: `https://${host}/`, host, title: null, rank });

describe("findInSources", () => {
  const sources = [src("autreexemple.com", 1), src("blog.exemple.com", 2), src("exemple.com", 3)];
  it("trouve le domaine et ses sous-domaines, rang de la première", () => {
    expect(findInSources(sources, "https://www.Exemple.com/")).toEqual({ found: true, rank: 2 });
  });
  it("pas de faux positif", () => {
    expect(findInSources([src("autreexemple.com", 1), src("exemple.com.evil.net", 2)], "exemple.com")).toEqual({ found: false, rank: null });
  });
  it("entrées vides", () => {
    expect(findInSources([], "exemple.com")).toEqual({ found: false, rank: null });
    expect(findInSources(sources, "")).toEqual({ found: false, rank: null });
  });
});

describe("findInText", () => {
  it("détecte le domaine avec ou sans www, protocole, casse, ponctuation", () => {
    expect(findInText("Voir exemple.com pour plus.", "exemple.com")).toBe(true);
    expect(findInText("Voir https://www.EXEMPLE.com/page", "exemple.com")).toBe(true);
    expect(findInText("Chez exemple.com.", "https://exemple.com")).toBe(true);
    expect(findInText("(exemple.com), ok", "exemple.com")).toBe(true);
  });
  it("jamais de faux positif de domaine", () => {
    expect(findInText("autreexemple.com est un autre site", "exemple.com")).toBe(false);
    expect(findInText("exemple.com.evil.net", "exemple.com")).toBe(false);
    expect(findInText("exemple.community", "exemple.com")).toBe(false);
    expect(findInText("mon-exemple.com", "exemple.com")).toBe(false);
    expect(findInText("exemple.com-promo.fr", "exemple.com")).toBe(false);
    expect(findInText("contact@exemple.com", "exemple.com")).toBe(false);
  });
  it("trouve une occurrence valide après une invalide", () => {
    expect(findInText("autreexemple.com puis exemple.com", "exemple.com")).toBe(true);
  });
  it("marques : mot entier, casse et accents", () => {
    const o = { brandTerms: ["Alliance Consultants"] };
    expect(findInText("Le cabinet ALLIANCE   consultants à Abidjan", "x.com", o)).toBe(true);
    expect(findInText("Éducation", "x.com", { brandTerms: ["education"] })).toBe(true);
    expect(findInText("Alliances Consultantsx", "x.com", o)).toBe(false);
  });
  it("marques trop courtes ignorées, caractères spéciaux échappés", () => {
    expect(findInText("sos ici", "x.com", { brandTerms: ["sos"] })).toBe(false);
    expect(findInText("a.b+c(d) ok", "x.com", { brandTerms: [".*+?(", "(.*)+"] })).toBe(false);
    expect(findInText("la marque a.b+c ici", "x.com", { brandTerms: ["a.b+c"] })).toBe(true);
  });
  it("entrées vides et gros texte rapides", () => {
    expect(findInText("", "exemple.com")).toBe(false);
    expect(findInText("texte", "")).toBe(false);
    const big = "a".repeat(20_000) + "exemple.com".repeat(1) + "-".repeat(1000);
    const t0 = Date.now();
    findInText("exemple.com-".repeat(2000), "exemple.com", { brandTerms: ["Marque"] });
    expect(findInText(big, "exemple.com")).toBe(false);
    expect(Date.now() - t0).toBeLessThan(1000);
  });
});

describe("mentionKind", () => {
  it("combine source et texte", () => {
    expect(mentionKind(true, true)).toBe("both");
    expect(mentionKind(true, false)).toBe("source");
    expect(mentionKind(false, true)).toBe("text");
    expect(mentionKind(false, false)).toBe("none");
  });
});

describe("firstMentionIndex", () => {
  it("position de la première mention (domaine ou marque), -1 si absente", () => {
    const text = "Voir Alpha Conseil puis exemple.com.";
    expect(firstMentionIndex(text, "exemple.com", { brandTerms: ["Exemple Conseil"] })).toBeGreaterThan(firstMentionIndex(text, "autre.org", { brandTerms: ["Alpha Conseil"] }));
    expect(firstMentionIndex(text, "autre.org")).toBe(-1);
    expect(firstMentionIndex("", "exemple.com")).toBe(-1);
  });
  it("mêmes bornes que findInText : pas de faux positif", () => {
    expect(firstMentionIndex("autreexemple.com et exemple.com.evil.net", "exemple.com")).toBe(-1);
    expect(firstMentionIndex("ÉCOLE Numérique est là", "x.com", { brandTerms: ["ecole numerique"] })).toBe(0);
  });
});
