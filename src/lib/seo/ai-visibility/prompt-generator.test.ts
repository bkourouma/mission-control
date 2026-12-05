import { describe, expect, it } from "vitest";
import { generatePromptSuggestions, MAX_COMPETITORS_USED, MAX_KEYWORDS_USED, type GeneratorInput } from "./prompt-generator";
import { promptKey, promptTextSchema } from "./prompts";
import { MAX_PROMPTS_PER_SITE } from "./types";

const base: GeneratorInput = {
  site: { name: "Exemple Conseil", domain: "exemple-conseil.ci", city: "Abidjan", country: "ci", language: "fr" },
  keywords: ["audit seo", "consultant en transformation digitale"],
  competitors: [{ domain: "concurrent-a.com", name: "Concurrent Alpha" }, { domain: "concurrent-b.ci" }],
  existing: [],
  room: MAX_PROMPTS_PER_SITE,
};

describe("generatePromptSuggestions", () => {
  it("propose tous les gabarits : qu'est-ce que, avis, comparatif, alternative, meilleur choix, prix", () => {
    const { suggestions } = generatePromptSuggestions(base);
    const texts = suggestions.map((s) => s.text);
    expect(texts).toContain("Qu'est-ce que Exemple Conseil ?");
    expect(texts).toContain("Quels sont les avis sur Exemple Conseil ?");
    expect(texts).toContain("Exemple Conseil ou Concurrent Alpha : lequel choisir ?");
    expect(texts).toContain("Exemple Conseil ou concurrent-b.ci : lequel choisir ?");
    expect(texts).toContain("Quelle est la meilleure alternative à Concurrent Alpha ?");
    expect(texts).toContain("Quel est le meilleur choix pour audit seo à Abidjan ?");
    expect(texts).toContain("Quel est le prix pour audit seo à Abidjan ?");
    expect(new Set(suggestions.map((s) => s.template))).toEqual(new Set(["about", "reviews", "compare", "alternative", "best", "price"]));
  });

  it("origin : keyword pour un mot-clé, manual sinon (aucune autre valeur)", () => {
    const { suggestions } = generatePromptSuggestions(base);
    for (const s of suggestions) {
      expect(["keyword", "manual"]).toContain(s.origin);
      expect(s.origin).toBe(s.template === "best" || s.template === "price" ? "keyword" : "manual");
    }
  });

  it("utilise le pays quand il n'y a pas de ville, et rien si le pays est inconnu", () => {
    const noCity = generatePromptSuggestions({ ...base, site: { ...base.site, city: null } }).suggestions.map((s) => s.text);
    expect(noCity).toContain("Quel est le meilleur choix pour audit seo en Côte d'Ivoire ?");
    const unknown = generatePromptSuggestions({ ...base, site: { ...base.site, city: null, country: "zz" } }).suggestions.map((s) => s.text);
    expect(unknown).toContain("Quel est le meilleur choix pour audit seo ?");
  });

  it("gabarits anglais quand la langue du site est l'anglais", () => {
    const texts = generatePromptSuggestions({ ...base, site: { ...base.site, language: "en", city: "Lagos" } }).suggestions.map((s) => s.text);
    expect(texts).toContain("What is Exemple Conseil?");
    expect(texts).toContain("Exemple Conseil vs Concurrent Alpha: which one should I choose?");
    expect(texts).toContain("What is the best audit seo in Lagos?");
  });

  it("sans doublon avec les invites existantes (accents, casse, ponctuation)", () => {
    const r = generatePromptSuggestions({ ...base, existing: ["QU'EST-CE QUE exemple conseil", "Quel est le prix pour audit seo a abidjan"] });
    const keys = r.suggestions.map((s) => promptKey(s.text));
    expect(keys).not.toContain(promptKey("Qu'est-ce que Exemple Conseil ?"));
    expect(keys).not.toContain(promptKey("Quel est le prix pour audit seo à Abidjan ?"));
    expect(r.skippedDuplicates).toBe(2);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("respecte le plafond restant", () => {
    const r = generatePromptSuggestions({ ...base, room: 3 });
    expect(r.suggestions).toHaveLength(3);
    expect(r.skippedNoRoom).toBeGreaterThan(0);
    // l'essentiel (marque, avis) passe avant les mots-clés
    expect(r.suggestions.map((s) => s.template)).toEqual(["about", "reviews", "compare"]);
    expect(generatePromptSuggestions({ ...base, room: 0 }).suggestions).toEqual([]);
    expect(generatePromptSuggestions({ ...base, room: -4 }).suggestions).toEqual([]);
    expect(generatePromptSuggestions({ ...base, room: Number.NaN }).suggestions).toEqual([]);
  });

  it("borne le nombre de mots-clés et de concurrents utilisés", () => {
    const keywords = Array.from({ length: 30 }, (_, i) => `mot clé numéro ${i}`);
    const competitors = Array.from({ length: 20 }, (_, i) => ({ domain: `rival${i}.com` }));
    const r = generatePromptSuggestions({ ...base, keywords, competitors, room: 500 });
    expect(r.suggestions.filter((s) => s.template === "best")).toHaveLength(MAX_KEYWORDS_USED);
    expect(r.suggestions.filter((s) => s.template === "compare")).toHaveLength(MAX_COMPETITORS_USED);
  });

  it("toutes les propositions respectent les règles d'une invite", () => {
    const r = generatePromptSuggestions({ ...base, keywords: ["a".repeat(200), "x\u0000y z", "   ", "<script>alert(1)</script> seo"], room: 100 });
    for (const s of r.suggestions) {
      expect(promptTextSchema.safeParse(s.text).success).toBe(true);
      expect(s.text).not.toMatch(/[<>]/);
    }
  });

  it("un mot-clé déjà formulé en question est repris tel quel, sans gabarit", () => {
    const r = generatePromptSuggestions({ ...base, keywords: ["Comment choisir un audit seo ?"] });
    expect(r.suggestions.map((s) => s.text)).toContain("Comment choisir un audit seo ?");
    expect(r.suggestions.filter((s) => s.template === "price")).toHaveLength(0);
  });

  it("sans mot-clé ni concurrent : seulement les invites sur la marque ; sans nom, le domaine sert de marque", () => {
    const r = generatePromptSuggestions({ ...base, keywords: [], competitors: [], site: { ...base.site, name: "" } });
    expect(r.suggestions.map((s) => s.text)).toEqual(["Qu'est-ce que exemple-conseil.ci ?", "Quels sont les avis sur exemple-conseil.ci ?"]);
  });
});
