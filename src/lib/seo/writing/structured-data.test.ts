import { describe, expect, it } from "vitest";
import { buildStructuredData, detectFaq, validateStructuredDataText, type StructuredDataInput } from "./structured-data";

const faqHtml =
  "<h2>Introduction</h2><p>Texte d'introduction.</p>" +
  "<h2>Quel est le prix d'une assurance auto ?</h2><p>Le prix dépend du profil du conducteur et du véhicule assuré.</p>" +
  "<h2>Comment résilier son contrat ?</h2><ul><li>Envoyez un courrier recommandé</li><li>Précisez la date d'échéance du contrat</li></ul>" +
  "<h2>Conclusion</h2><p>Merci de votre lecture.</p>";

const base: StructuredDataInput = {
  title: "Assurance auto : le guide",
  seoTitle: null,
  metaDescription: "Tout savoir sur l'assurance auto.",
  authorName: "Awa Koné",
  authorBio: "Courtière en assurance.",
  sources: [{ titre: "Code des assurances", url: "https://exemple.org/code" }],
  html: "<p>Texte.</p>",
  createdAt: "2026-01-02T10:00:00.000Z",
  updatedAt: new Date("2026-02-03T11:00:00.000Z"),
  languageCode: "fr",
  site: { name: "Mon Courtier", domain: "https://courtier.example/" },
};

describe("detectFaq", () => {
  it("détecte des questions-réponses (paragraphes et listes)", () => {
    const pairs = detectFaq(faqHtml);
    expect(pairs).toHaveLength(2);
    expect(pairs[0].question).toBe("Quel est le prix d'une assurance auto ?");
    expect(pairs[0].answer).toContain("profil du conducteur");
    expect(pairs[1].answer).toBe("Envoyez un courrier recommandé Précisez la date d'échéance du contrat");
  });

  it("n'accepte pas une seule question", () => {
    expect(detectFaq("<h2>Une question ici ?</h2><p>Réponse assez longue pour compter ici.</p><h2>Suite</h2><p>Texte.</p>")).toEqual([]);
  });

  it("ignore une question sans réponse", () => {
    const html = "<h2>Première question ?</h2><h2>Deuxième question ?</h2><p>Une réponse suffisamment longue ici.</p><h2>Troisième ?</h2><p>Oui.</p>";
    expect(detectFaq(html)).toEqual([]);
  });

  it("ignore les intertitres sans point d'interrogation", () => {
    expect(detectFaq("<h2>Le prix</h2><p>Un texte assez long pour être une réponse.</p><h2>Le délai</h2><p>Un autre texte assez long ici.</p>")).toEqual([]);
  });

  it("gère les H3 et s'arrête au titre de niveau supérieur", () => {
    const html =
      "<h2>FAQ</h2><h3>Est-ce cher ?</h3><p>Pas du tout, le tarif reste très abordable.</p>" +
      "<h3>Est-ce rapide ?</h3><p>Oui, la souscription prend cinq minutes environ.</p><h2>Fin</h2><p>Un dernier paragraphe de conclusion.</p>";
    const pairs = detectFaq(html);
    expect(pairs.map((p) => p.question)).toEqual(["Est-ce cher ?", "Est-ce rapide ?"]);
    expect(pairs[1].answer).not.toContain("dernier paragraphe");
  });

  it("renvoie une liste vide pour un contenu vide", () => {
    expect(detectFaq("")).toEqual([]);
  });
});

describe("buildStructuredData", () => {
  it("produit un Article complet sans inventer d'adresse ni d'image", () => {
    const [article, ...rest] = buildStructuredData(base);
    expect(rest).toEqual([]);
    expect(article).toEqual({
      "@context": "https://schema.org",
      "@type": "Article",
      headline: "Assurance auto : le guide",
      description: "Tout savoir sur l'assurance auto.",
      author: { "@type": "Person", name: "Awa Koné", description: "Courtière en assurance." },
      dateModified: "2026-02-03T11:00:00.000Z",
      publisher: { "@type": "Organization", name: "Mon Courtier", url: "https://courtier.example" },
      inLanguage: "fr",
      citation: [{ "@type": "CreativeWork", name: "Code des assurances", url: "https://exemple.org/code" }],
    });
  });

  it("préfère le titre SEO et tronque le headline à 110 caractères", () => {
    const [a] = buildStructuredData({ ...base, seoTitle: "x".repeat(200) });
    expect((a.headline as string).length).toBe(110);
    expect(buildStructuredData({ ...base, seoTitle: "Titre SEO" })[0].headline).toBe("Titre SEO");
  });

  it("n'écrit aucun auteur ni description sans données", () => {
    const [a] = buildStructuredData({ ...base, authorName: "  ", authorBio: "Bio seule", metaDescription: null, sources: [] });
    expect(a).not.toHaveProperty("author");
    expect(a).not.toHaveProperty("description");
    expect(a).not.toHaveProperty("citation");
  });

  it("omet la description de l'auteur sans biographie", () => {
    const [a] = buildStructuredData({ ...base, authorBio: null });
    expect(a.author).toEqual({ "@type": "Person", name: "Awa Koné" });
  });

  it("ajoute un FAQPage quand une FAQ est détectée", () => {
    const out = buildStructuredData({ ...base, html: faqHtml });
    expect(out).toHaveLength(2);
    const faq = out[1] as { "@type": string; mainEntity: { name: string; acceptedAnswer: { text: string } }[] };
    expect(faq["@type"]).toBe("FAQPage");
    expect(faq.mainEntity).toHaveLength(2);
    expect(faq.mainEntity[0].name).toContain("prix");
  });

  it("ignore les sources sans adresse web et les dates illisibles", () => {
    const [a] = buildStructuredData({ ...base, sources: [{ titre: "x", url: "javascript:alert(1)" }, { titre: "", url: "https://a.example/p" }], createdAt: "n'importe quoi" });
    expect(a.citation).toEqual([{ "@type": "CreativeWork", name: "https://a.example/p", url: "https://a.example/p" }]);
    expect(a).not.toHaveProperty("datePublished");
  });

  it("n'émet jamais datePublished, même avec une date de création valide", () => {
    const [a] = buildStructuredData(base);
    expect(a).not.toHaveProperty("datePublished");
    expect(a.dateModified).toBe("2026-02-03T11:00:00.000Z");
  });
});

describe("validateStructuredDataText", () => {
  it("accepte un JSON-LD généré : aucune erreur", () => {
    const result = validateStructuredDataText(JSON.stringify(buildStructuredData({ ...base, html: faqHtml })));
    expect(result.items).toBe(2);
    expect(result.findings.filter((f) => f.severity === "error")).toEqual([]);
  });

  it("signale l'absence d'auteur par un avertissement", () => {
    const result = validateStructuredDataText(JSON.stringify(buildStructuredData({ ...base, authorName: null })));
    expect(result.findings.filter((f) => f.severity === "error")).toEqual([]);
    expect(result.findings.some((f) => f.severity === "warning" && f.property === "author" && f.type === "Article")).toBe(true);
  });

  it("datePublished absent : seul un avertissement « recommandé », aucune erreur", () => {
    const result = validateStructuredDataText(JSON.stringify(buildStructuredData(base)));
    expect(result.findings.filter((f) => f.severity === "error")).toEqual([]);
    expect(result.findings.some((f) => f.severity === "warning" && f.property === "datePublished" && f.type === "Article")).toBe(true);
  });

  it("signale une headline manquante", () => {
    const result = validateStructuredDataText(JSON.stringify(buildStructuredData({ ...base, title: "", seoTitle: null })));
    expect(result.findings.some((f) => f.severity === "error" && f.property === "headline")).toBe(true);
  });

  it("signale un JSON cassé par une erreur", () => {
    const result = validateStructuredDataText("{ pas du json");
    expect(result.items).toBe(0);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({ severity: "error", type: "general", property: null });
  });

  it("document antérieur : null ou vide donne aucun constat", () => {
    expect(validateStructuredDataText(null)).toEqual({ items: 0, findings: [] });
    expect(validateStructuredDataText("")).toEqual({ items: 0, findings: [] });
  });

  it("un JSON qui n'est pas un objet est une erreur", () => {
    expect(validateStructuredDataText("42").findings[0].severity).toBe("error");
  });
});
