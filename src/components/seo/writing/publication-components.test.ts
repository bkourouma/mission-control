import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PublicationPanel, type PublicationPanelProps } from "./publication-panel";
import type { PublicationFields } from "./publication-logic";
import { ProposalCard } from "./titles-panel";

const norm = (s: string) => s.replace(/[  ]/g, " ").replace(/&#x27;/g, "'");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => norm(renderToStaticMarkup(el));
const noop = () => undefined;

const FIELDS: PublicationFields = { seoTitle: "", metaDescription: "", slug: "", authorName: "", authorBio: "", sources: [] };
const base: PublicationPanelProps = {
  fields: FIELDS,
  onChange: noop,
  documentTitle: "Assurance auto en Côte d'Ivoire",
  html: "<p>Un texte sans chiffre.</p>",
  structuredData: null,
  structuredDataFindings: [],
  profileAuthor: null,
  onShowPassage: noop,
};
const render = (over: Partial<PublicationPanelProps> = {}) => html(createElement(PublicationPanel, { ...base, ...over }));

describe("PublicationPanel (rendu statique)", () => {
  it("sections dans l'ordre, état vide et aides", () => {
    const h = render();
    const order = [
      "Titre SEO et méta-description",
      "Adresse de la page (slug)",
      "Auteur",
      "Sources",
      "Contrôles : affirmations chiffrées à vérifier",
      "Données structurées",
    ].map((t) => h.indexOf(t));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(h).toContain("Le titre du document sera utilisé.");
    expect(h).toContain("Aucune adresse choisie : WordPress la déduira du titre.");
    expect(h).toContain("La génération ne citera que ces sources.");
    expect(h).toContain("Aucune source pour le moment");
    expect(h).toContain("Aucune affirmation chiffrée sans source");
    expect(h).toContain("Proposer depuis le titre");
    expect(h).toContain("Titre SEO");
    expect(h).toContain("Méta-description");
  });

  it("sans JSON-LD : message d'attente et mention de l'export", () => {
    const h = render();
    expect(h).toContain("Elles seront générées au prochain enregistrement.");
    expect(h).toContain("export HTML");
    expect(h).toContain("WordPress");
    expect(h).not.toContain("Voir le balisage");
  });

  it("avec JSON-LD : types, constats (erreurs avant avertissements) et aperçu", () => {
    const h = render({
      structuredData: JSON.stringify([{ "@type": "Article", headline: "T" }, { "@type": "FAQPage" }]),
      structuredDataFindings: [
        { severity: "warning", message: "Image absente" },
        { severity: "error", message: "Date manquante" },
      ],
    });
    expect(h).toContain("Article, FAQPage");
    expect(h).toContain("Voir le balisage (JSON-LD)");
    expect(h).toContain("&quot;headline&quot;");
    expect(h.indexOf("Date manquante")).toBeLessThan(h.indexOf("Image absente"));
    expect(h).toContain("À corriger");
  });

  it("slug invalide : message d'erreur relié au champ", () => {
    const h = render({ fields: { ...FIELDS, slug: "Mon Slug" } });
    expect(h).toContain('aria-invalid="true"');
    expect(h).toContain("espace");
    expect(h).toContain('role="alert"');
    expect(h).toMatch(/aria-describedby="[^"]*-slug-error"/);
  });

  it("slug valide : aperçu de l'adresse", () => {
    const h = render({ fields: { ...FIELDS, slug: "mon-slug" } });
    expect(h).toContain("/mon-slug");
  });

  it("compteur de longueur du titre SEO", () => {
    expect(render({ fields: { ...FIELDS, seoTitle: "a".repeat(72) } })).toContain("72 caractères : trop long");
    expect(render({ fields: { ...FIELDS, seoTitle: "a".repeat(50) } })).toContain("50 caractères : bonne longueur");
  });

  it("auteur : bouton de reprise seulement si vide et fiche renseignée", () => {
    const author = { name: "Awa Koné", bio: "Courtière." };
    expect(render({ profileAuthor: author })).toContain("Reprendre l&#x27;auteur de la fiche du site".replace("&#x27;", "'"));
    expect(render({ profileAuthor: author, fields: { ...FIELDS, authorName: "Moi" } })).not.toContain("Reprendre l'auteur");
    const none = render({ profileAuthor: null });
    expect(none).not.toContain("Reprendre l'auteur");
    expect(none).toContain("dans la fiche du site");
  });

  it("sources : adresse invalide signalée, retrait possible", () => {
    const h = render({ fields: { ...FIELDS, sources: [{ titre: "Mauvaise", url: "ftp://x" }] } });
    expect(h).toContain("L'adresse doit commencer par http:// ou https://.");
    expect(h).toContain("Retirer la source 1");
    expect(h).toContain("Ajouter une source");
  });

  it("affirmations chiffrées : phrase, type et bouton ; une source déclarée les masque", () => {
    const text = "<p>Le marché a progressé de 35 % en 2025.</p>";
    const h = render({ html: text });
    expect(h).toContain("Voir le passage");
    expect(h).toContain("35 %");
    expect(h).toContain("Pourcentage");
    const sourced = render({ html: text, fields: { ...FIELDS, sources: [{ titre: "Le marché a progressé", url: "https://ins.ci" }] } });
    expect(sourced).toContain("Aucune affirmation chiffrée sans source");
  });

  it("désactivé : champs inactifs", () => {
    expect(render({ disabled: true })).toContain("disabled");
  });
});

describe("ProposalCard : retenir comme titre SEO / méta-description", () => {
  const card = (kind: "title" | "description", onUse?: () => void) =>
    html(createElement(ProposalCard, { kind, index: 0, value: "Texte", onChange: noop, onCopy: noop, onUse }));
  it("boutons présents seulement avec onUse", () => {
    expect(card("title", noop)).toContain("Retenir comme titre SEO");
    expect(card("description", noop)).toContain("Retenir comme méta-description");
    expect(card("title")).not.toContain("Retenir comme");
  });
});
