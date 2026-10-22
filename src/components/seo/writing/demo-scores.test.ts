import { describe, expect, it } from "vitest";
import {
  SEO_CHECK_IDS,
  SEO_CHECK_LABELS,
  countWords,
  emptyBrief,
  htmlToText,
  readabilityLevel,
  type ContentBrief,
} from "@/lib/seo/writing/types";
import type { ScoreInput } from "./api-types";
import { computeDemoScores, estimateSyllables, foldText, splitSentences } from "./demo-scores";

const BRIEF: ContentBrief = {
  ...emptyBrief("audit seo"),
  wordCount: { min: 40, target: 100, max: 250 },
  tone: 4,
  readability: { index: 58, level: "fairly_hard" },
  terms: [
    { term: "audit seo", weight: 0.9, occurrences: 3 },
    { term: "crawl", weight: 0.6, occurrences: 2 },
    { term: "indexation", weight: 0.6, occurrences: 2 },
    { term: "Search Console", weight: 0.5, occurrences: 1 },
  ],
  topics: [
    { id: "technique", label: "Analyse technique", terms: ["crawl", "indexation", "vitesse"], urls: [], pageCount: 4 },
    { id: "outils", label: "Outils", terms: ["Search Console", "Lighthouse"], urls: [], pageCount: 3 },
    { id: "liens", label: "Netlinking", terms: ["backlinks", "netlinking"], urls: [], pageCount: 2 },
  ],
};

const HTML =
  "<h2>Pourquoi réaliser un audit SEO ?</h2>" +
  "<p>Un audit SEO permet de repérer les freins au référencement de votre site. Le crawl révèle les pages inaccessibles, " +
  "et l'indexation montre ce que Google retient réellement.</p>" +
  '<p>La <a href="/services/referencement">page de nos services</a> et <a href="https://www.exemple.example/blog/guide">notre guide</a> ' +
  "complètent cette lecture. Consultez ensuite la Search Console chaque semaine.</p>" +
  '<img src="a.jpg" alt="Tableau de bord">' +
  "<p>" + "Le sujet mérite une attention régulière et un suivi simple à mettre en place dans le temps. ".repeat(8) + "</p>";

const INPUT: ScoreInput = { html: HTML, title: "Audit SEO : méthode complète pour votre site", keyword: "audit seo", brief: BRIEF, siteDomain: "exemple.example" };

function statusOf(id: (typeof SEO_CHECK_IDS)[number], input: ScoreInput = INPUT) {
  return computeDemoScores(input).seo.checks.find((c) => c.id === id)?.status;
}

describe("outils de texte", () => {
  it("simplifie sans changer la longueur", () => {
    const text = "Éléphant Œuvre L’été çà";
    expect(foldText(text)).toHaveLength(text.length);
    expect(foldText("Éléphant ÇA")).toBe("elephant ca");
    expect(foldText("l’été")).toBe("l'ete");
  });

  it("estime les syllabes", () => {
    expect(estimateSyllables("chat")).toBe(1);
    expect(estimateSyllables("maison")).toBe(2);
    expect(estimateSyllables("référencement")).toBeGreaterThanOrEqual(4);
    expect(estimateSyllables("")).toBe(1);
  });

  it("découpe en phrases avec des positions exactes", () => {
    const text = "Bonjour à tous. Comment allez-vous ?\nTrès bien !";
    const sentences = splitSentences(text);
    expect(sentences.map((s) => s.text)).toEqual(["Bonjour à tous.", "Comment allez-vous ?", "Très bien !"]);
    for (const s of sentences) expect(text.slice(s.start, s.end)).toBe(s.text);
  });
});

describe("computeDemoScores", () => {
  const scores = computeDemoScores(INPUT);

  it("renvoie un résultat complet et cohérent avec les types", () => {
    expect(scores.seo.checks.map((c) => c.id)).toEqual([...SEO_CHECK_IDS]);
    for (const c of scores.seo.checks) {
      expect(c.label).toBe(SEO_CHECK_LABELS[c.id]);
      expect(["pass", "warn", "fail"]).toContain(c.status);
      expect(c.detail.length).toBeGreaterThan(10);
    }
    expect(scores.content.perTopic.map((t) => t.topicId)).toEqual(["technique", "outils", "liens"]);
    for (const t of scores.content.perTopic) {
      expect(t.score).toBeGreaterThanOrEqual(0);
      expect(t.score).toBeLessThanOrEqual(100);
      expect(t.termsFound.length + t.termsMissing.length).toBe(BRIEF.topics.find((b) => b.id === t.topicId)?.terms.length);
    }
    for (const n of [scores.content.score, scores.seo.score]) {
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThanOrEqual(100);
    }
    expect(scores.readability.level).toBe(readabilityLevel(scores.readability.index).id);
    expect(scores.readability.targetIndex).toBe(58);
    expect(scores.tone.targetLevel).toBe(4);
    expect(scores.tone.label.length).toBeGreaterThan(0);
  });

  it("couvre les sujets selon les termes présents, sans tenir compte de la casse ni des accents", () => {
    const [technique, outils, liens] = scores.content.perTopic;
    expect(technique.termsFound).toEqual(["crawl", "indexation"]);
    expect(technique.termsMissing).toEqual(["vitesse"]);
    expect(technique.covered).toBe(true);
    expect(outils.termsFound).toEqual(["Search Console"]);
    expect(liens.covered).toBe(false);
    expect(scores.topics.missingTopicIds).toEqual(["liens"]);
    const accents = computeDemoScores({ ...INPUT, html: "<p>Le CRAWL et l'INDEXATION.</p>" });
    expect(accents.content.perTopic[0].termsFound).toEqual(["crawl", "indexation"]);
    const sans = computeDemoScores({ ...INPUT, brief: { ...BRIEF, terms: [{ term: "référencement", weight: 1, occurrences: 1 }] }, html: "<p>le REFERENCEMENT</p>" });
    expect(sans.seo.checks.find((c) => c.id === "recommended_terms")?.status).toBe("pass");
  });

  it("applique les dix contrôles SEO sur un texte soigné", () => {
    expect(statusOf("keyword_in_title")).toBe("pass");
    expect(statusOf("keyword_in_intro")).toBe("pass");
    expect(statusOf("keyword_in_h2")).toBe("pass");
    expect(statusOf("recommended_terms")).toBe("pass");
    expect(statusOf("title_present")).toBe("pass");
    expect(statusOf("title_length")).toBe("pass");
    expect(statusOf("image_alts")).toBe("pass");
    expect(statusOf("internal_links")).toBe("pass");
    expect(statusOf("keyword_stuffing")).toBe("pass");
    expect(statusOf("length_in_range")).toBe("pass");
    expect(scores.seo.score).toBe(100);
  });

  it("détecte les défauts : titre, images sans alt, liens, longueur", () => {
    const bad: ScoreInput = {
      ...INPUT,
      title: "",
      html: '<p>Un texte court.</p><img src="a.jpg"><img src="b.jpg" alt=""><a href="https://autre.example/x">dehors</a>',
    };
    expect(statusOf("title_present", bad)).toBe("fail");
    expect(statusOf("title_length", bad)).toBe("fail");
    expect(statusOf("keyword_in_title", bad)).toBe("fail");
    expect(statusOf("image_alts", bad)).toBe("fail");
    expect(statusOf("internal_links", bad)).toBe("fail");
    expect(statusOf("keyword_in_h2", bad)).toBe("warn");
    expect(statusOf("length_in_range", bad)).toBe("fail");
    expect(statusOf("title_length", { ...INPUT, title: "Audit" })).toBe("warn");
  });

  it("signale l'absence de mot-clé cible", () => {
    const noKeyword = computeDemoScores({ ...INPUT, keyword: "", brief: { ...BRIEF, keyword: "" } });
    expect(noKeyword.seo.checks.find((c) => c.id === "keyword_in_title")?.status).toBe("warn");
  });

  it("est déterministe", () => {
    expect(computeDemoScores(INPUT)).toEqual(computeDemoScores({ ...INPUT }));
  });

  it("surligne des phrases avec des positions valides dans le texte brut", () => {
    const text = htmlToText(HTML);
    expect(scores.topics.sentences.length).toBeGreaterThan(0);
    for (const s of scores.topics.sentences) {
      expect(text.slice(s.start, s.end)).toBe(s.text);
      expect(BRIEF.topics.map((t) => t.id)).toContain(s.topicId);
    }
  });

  it("note la lisibilité : phrases courtes plus faciles que phrases longues", () => {
    const short = computeDemoScores({ ...INPUT, html: "<p>Le chat dort. Il fait beau. Nous mangeons.</p>" });
    const long = computeDemoScores({
      ...INPUT,
      html: "<p>L’optimisation de l’indexation institutionnelle nécessite incontestablement une compréhension approfondie des problématiques d’accessibilité informationnelle contemporaines.</p>",
    });
    expect(short.readability.index).toBeGreaterThan(long.readability.index);
  });

  it("repère les phrases éloignées du ton visé", () => {
    const familier = computeDemoScores({ ...INPUT, brief: { ...BRIEF, tone: 5 }, html: "<p>Salut, c'est super cool ton truc !</p><p>Franchement sympa.</p>" });
    expect(familier.tone.level).toBeLessThanOrEqual(2);
    expect(familier.tone.farSentences.length).toBeGreaterThan(0);
    for (const s of familier.tone.farSentences) expect(s.distance).toBeGreaterThanOrEqual(2);
  });
});

describe("cas limites et performances", () => {
  it("un texte vide donne des notes à 0 sans erreur", () => {
    for (const html of ["", "<p></p>", "   "]) {
      const s = computeDemoScores({ ...INPUT, html });
      expect(s.content.score).toBe(0);
      expect(s.seo.score).toBe(0);
      expect(s.readability.index).toBe(0);
      expect(s.topics.sentences).toEqual([]);
      expect(s.tone.farSentences).toEqual([]);
      expect(s.seo.checks).toHaveLength(10);
      expect(s.content.perTopic.every((t) => t.score === 0 && !t.covered)).toBe(true);
    }
  });

  it("un texte sans le mot-clé échoue aux contrôles du mot-clé", () => {
    const s = computeDemoScores({ ...INPUT, title: "Autre sujet", html: "<h2>Autre</h2><p>Un texte qui parle de tout autre chose.</p>" });
    const byId = (id: string) => s.seo.checks.find((c) => c.id === id)?.status;
    expect(byId("keyword_in_title")).toBe("fail");
    expect(byId("keyword_in_intro")).toBe("fail");
    expect(byId("keyword_in_h2")).toBe("fail");
    expect(byId("keyword_stuffing")).toBe("pass");
  });

  it("détecte le bourrage de mot-clé", () => {
    const html = `<p>${"Audit seo audit seo audit seo. ".repeat(10)}Et voilà un peu de texte pour finir proprement la page web.</p>`;
    expect(statusOf("keyword_stuffing", { ...INPUT, html })).toBe("fail");
    const moderate = `<p>Audit seo. ${"mot ".repeat(65)}</p>`;
    expect(statusOf("keyword_stuffing", { ...INPUT, html: moderate })).toBe("warn");
  });

  it("traite 3 000 mots en moins de 30 ms", () => {
    const paragraph =
      "Le crawl des robots détermine l'indexation de chaque page, et l'audit SEO relève les erreurs techniques. " +
      "Nous consultons la Search Console pour suivre les backlinks et la vitesse de chargement du site. ";
    const html = Array.from({ length: 110 }, (_, i) => (i % 10 === 0 ? `<h2>Section ${i}</h2>` : `<p>${paragraph}</p>`)).join("");
    expect(countWords(htmlToText(html))).toBeGreaterThan(2900);
    computeDemoScores({ ...INPUT, html }); // échauffement
    // Meilleur de cinq mesures : évite un faux échec quand la machine est chargée par d'autres tests.
    let best = Infinity;
    for (let i = 0; i < 5; i++) {
      const start = performance.now();
      computeDemoScores({ ...INPUT, html });
      best = Math.min(best, performance.now() - start);
    }
    expect(best).toBeLessThan(30);
  });
});
