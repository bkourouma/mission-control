import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { emptyBrief, type ContentBrief } from "@/lib/seo/writing/types";
import type { ScoreInput } from "./api-types";
import { computeLiveAnalysis, computeLiveScores } from "./live-scores";
import { ScoresPanel } from "./scores-panel";
import { topicColorFor } from "./topic-colors";

const norm = (s: string) => s.replace(/[  ]/g, " ");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => norm(renderToStaticMarkup(el));

const BRIEF: ContentBrief = {
  ...emptyBrief("chaudière à condensation"),
  wordCount: { min: 300, target: 600, max: 900 },
  terms: [
    { term: "chaudière à condensation", weight: 1, occurrences: 6 },
    { term: "rendement", weight: 0.7, occurrences: 3 },
    { term: "entretien", weight: 0.6, occurrences: 3 },
    { term: "MaPrimeRénov'", weight: 0.5, occurrences: 2 },
  ],
  readability: { index: 55, level: "fairly_hard" },
  topics: [
    { id: "choix", label: "Choisir sa chaudière", terms: ["chaudière à condensation", "rendement", "puissance"], urls: [], pageCount: 8 },
    { id: "entretien", label: "Entretien annuel", terms: ["entretien", "contrat", "technicien"], urls: [], pageCount: 6 },
    { id: "aides", label: "Aides financières", terms: ["MaPrimeRénov'", "subvention", "prime"], urls: [], pageCount: 4 },
  ],
  tone: 3,
  sources: [{ url: "https://exemple.fr/a", title: "A", wordCount: 900, readAt: "2026-10-01T00:00:00.000Z" }],
};

const ARTICLE =
  "<h1>Chaudière à condensation : le guide pour bien choisir</h1>" +
  "<p>Une chaudière à condensation récupère la chaleur des fumées pour améliorer son rendement. " +
  "Elle consomme moins de gaz qu'une chaudière classique, et elle convient à la plupart des logements anciens. " +
  "Avant d'acheter, il faut estimer la puissance dont votre maison a besoin.</p>" +
  "<h2>L'entretien annuel est obligatoire</h2>" +
  "<p>Un technicien qualifié doit passer chaque année. Il vérifie la combustion, nettoie le brûleur et remet une attestation. " +
  "Un contrat d'entretien évite de chercher un professionnel en urgence, et il fixe le prix de la visite.</p>" +
  "<h2>Les aides financières</h2>" +
  "<p>MaPrimeRénov' peut financer une partie de l'installation. Votre foyer doit respecter des plafonds de ressources. " +
  "Certaines collectivités versent aussi une subvention complémentaire. Demandez un devis avant de signer.</p>" +
  '<p>Pour aller plus loin, lisez notre <a href="/blog/entretien-chaudiere">guide de l\'entretien</a> et ' +
  '<a href="https://www.service-public.fr/">le site officiel</a>.</p>';

function input(htmlContent: string, overrides: Partial<ScoreInput> = {}): ScoreInput {
  return { html: htmlContent, title: "Chaudière à condensation : le guide", keyword: "chaudière à condensation", brief: BRIEF, siteDomain: "exemple.fr", ...overrides };
}

describe("computeLiveScores sur un texte français réaliste", () => {
  const analysis = computeLiveAnalysis(input(ARTICLE));
  const { scores, details } = analysis;

  it("renvoie les notes du moteur et le même objet pour un appel identique (cache)", () => {
    expect(computeLiveScores(input(ARTICLE))).toBe(scores);
    expect(computeLiveAnalysis(input(ARTICLE))).toBe(analysis);
  });

  it("notes dans les bornes, sujets couverts et lisibilité mesurée", () => {
    expect(scores.content.score).toBeGreaterThan(30);
    expect(scores.content.perTopic.map((t) => t.topicId)).toEqual(["choix", "entretien", "aides"]);
    expect(scores.seo.checks.length).toBeGreaterThan(5);
    expect(scores.readability.topAverage).toBe(55);
    expect(details.stats.wordCount).toBeGreaterThan(100);
    expect(details.stats.bodySentenceCount).toBeGreaterThan(5);
  });

  it("les positions du détail pointent vers les phrases du texte brut", () => {
    for (const h of details.highlights) {
      const sentence = details.sentences.find((s) => s.start === h.start && s.end === h.end);
      expect(sentence).toBeDefined();
      expect(details.text.slice(h.start, h.end)).toBe(sentence?.text);
    }
  });

  it("le panneau affiche les libellés des vraies données", () => {
    const out = html(
      createElement(ScoresPanel, { scores, stats: details.stats, brief: BRIEF, showTopics: true, onShowTopicsChange: () => undefined }),
    );
    expect(out).toContain("Score de contenu");
    expect(out).toContain("Choisir sa chaudière");
    expect(out).toContain("Entretien annuel");
    expect(out).toContain("Moyenne du top 10");
    expect(out).toContain("Indice visé");
    expect(out).toContain(scores.readability.label);
    expect(out).toContain("Niveaux de ton");
    expect(out).not.toContain("Écrivez au moins");
    expect(out).not.toContain("NaN");
    expect(out).not.toContain("undefined");
  });

  it("la légende du panneau et le surlignage donnent la même couleur à un sujet", () => {
    const out = html(
      createElement(ScoresPanel, { scores, stats: details.stats, brief: BRIEF, showTopics: true, onShowTopicsChange: () => undefined }),
    );
    for (const topic of BRIEF.topics) {
      const swatch = topicColorFor(BRIEF.topics, topic.id).swatch;
      expect(out.toLowerCase()).toContain(swatch);
    }
  });
});

describe("textes courts ou vides", () => {
  it("texte vide : pas de niveau de lisibilité ni de ton trompeur", () => {
    const { scores, details } = computeLiveAnalysis(input(""));
    expect(details.stats.wordCount).toBe(0);
    const out = html(createElement(ScoresPanel, { scores, stats: details.stats, brief: BRIEF, showTopics: true, onShowTopicsChange: () => undefined }));
    expect(out).toContain("Écrivez au moins 20 mots pour mesurer la lisibilité.");
    expect(out).toContain("Écrivez au moins 20 mots pour estimer le ton.");
    expect(out).not.toContain("Échelle, du plus facile au plus difficile");
    expect(out).not.toContain("Niveaux de ton");
  });

  it("quelques mots seulement : même message, notes SEO et de contenu toujours présentes", () => {
    const { scores, details } = computeLiveAnalysis(input("<p>La chaudière à condensation chauffe.</p>"));
    const out = html(createElement(ScoresPanel, { scores, stats: details.stats, brief: BRIEF, showTopics: true, onShowTopicsChange: () => undefined }));
    expect(out).toContain("Écrivez au moins 20 mots");
    expect(out).toContain("Contrôles SEO");
  });

  it("sans les statistiques du moteur, le panneau les estime à partir des phrases des notes", () => {
    const { scores } = computeLiveAnalysis(input(ARTICLE));
    const long = html(createElement(ScoresPanel, { scores, brief: BRIEF, showTopics: true, onShowTopicsChange: () => undefined }));
    expect(long).not.toContain("Écrivez au moins");
    const short = computeLiveAnalysis(input("<p>Trois petits mots.</p>")).scores;
    const out = html(createElement(ScoresPanel, { scores: short, brief: BRIEF, showTopics: true, onShowTopicsChange: () => undefined }));
    expect(out).toContain("Écrivez au moins 20 mots pour mesurer la lisibilité.");
  });

  it("brief sans page lue : moyenne du top 10 et indice visé affichent un tiret, avec une explication", () => {
    const noSources: ContentBrief = { ...BRIEF, sources: [] };
    const { scores, details } = computeLiveAnalysis(input(ARTICLE, { brief: noSources }));
    expect(scores.readability.topAverage).toBeNull();
    expect(scores.readability.targetIndex).toBeNull();
    const out = html(createElement(ScoresPanel, { scores, stats: details.stats, brief: noSources, showTopics: true, onShowTopicsChange: () => undefined }));
    expect(out).toMatch(/Moyenne du top 10<\/dt><dd[^>]*>—<\/dd>/);
    expect(out).toMatch(/Indice visé<\/dt><dd[^>]*>—<\/dd>/);
    expect(out).toContain("le brief ne contient aucune page de référence");
    expect(out).not.toContain("NaN");
  });

  it("ton conforme : aucune phrase éloignée, message dédié", () => {
    const neutral =
      "<p>Cette installation fonctionne au gaz naturel. Elle chauffe les pièces principales du logement. " +
      "Le technicien contrôle chaque année les principaux organes de sécurité. Le propriétaire conserve ensuite l'attestation remise.</p>";
    const { scores, details } = computeLiveAnalysis(input(neutral));
    const out = html(createElement(ScoresPanel, { scores, stats: details.stats, brief: BRIEF, showTopics: true, onShowTopicsChange: () => undefined }));
    if (scores.tone.farSentences.length === 0) expect(out).toContain("Aucune phrase ne s&#x27;écarte nettement du ton visé");
    expect(out).not.toContain("undefined");
  });

  it("contrôles « Sans objet » : affichés comme validés avec leur explication, sans valeur parasite", () => {
    const { scores, details } = computeLiveAnalysis(input("<p>Un texte très court sans lien ni image.</p>"));
    const notApplicable = scores.seo.checks.filter((c) => c.detail?.startsWith("Sans objet"));
    const out = html(createElement(ScoresPanel, { scores, stats: details.stats, brief: BRIEF, showTopics: true, onShowTopicsChange: () => undefined }));
    for (const c of notApplicable) expect(out).toContain(c.label);
    expect(out).not.toContain("NaN");
  });
});

/** Texte de `words` mots environ, fait de phrases variées pour que le cache par phrase serve vraiment. */
function longHtml(words: number, variant = ""): string {
  const topics = ["chaudière à condensation", "entretien annuel", "aides financières", "installation du système", "contrat de maintenance", "rendement énergétique"];
  const paragraphs: string[] = [];
  let count = 0;
  let i = 0;
  while (count < words) {
    const sentences: string[] = [];
    for (let k = 0; k < 5; k += 1) {
      const t = topics[(i + k) % topics.length];
      sentences.push(`Le sujet numéro ${i}${k} de ${t} demande une attention particulière pour les familles qui hésitent encore${variant && i === 7 && k === 2 ? ` ${variant}` : ""}.`);
    }
    const text = sentences.join(" ");
    count += text.split(/\s+/).length;
    paragraphs.push(`<p>${text}</p>`);
    i += 1;
  }
  return paragraphs.join("");
}

describe("performance", () => {
  it("3 000 mots : un premier calcul, puis une phrase modifiée, restent rapides (bornes très larges)", () => {
    const base = longHtml(3000);
    const edited = longHtml(3000, "et surtout pour leur budget");
    const startFirst = performance.now();
    computeLiveAnalysis(input(base));
    const first = performance.now() - startFirst;
    const startSecond = performance.now();
    const second = computeLiveAnalysis(input(edited));
    const incremental = performance.now() - startSecond;
    expect(second.details.stats.wordCount).toBeGreaterThan(2900);
    expect(first).toBeLessThan(3000);
    expect(incremental).toBeLessThan(1000);
  });
});
