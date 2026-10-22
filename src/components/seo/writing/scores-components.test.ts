import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ContentBrief, ContentScores, SeoCheck } from "@/lib/seo/writing/types";
import { SEO_CHECK_IDS, SEO_CHECK_LABELS } from "@/lib/seo/writing/types";
import { ScoresPanel } from "./scores-panel";

const norm = (s: string) => s.replace(/[  ]/g, " ");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => norm(renderToStaticMarkup(el));

const BRIEF: ContentBrief = {
  keyword: "isolation combles",
  wordCount: { min: 600, target: 900, max: 1300 },
  terms: [],
  questions: [],
  outline: [],
  readability: { index: 60, level: "fairly_easy" },
  topics: [
    { id: "prix", label: "Prix et aides", terms: ["tarif", "devis"], urls: [], pageCount: 6 },
    { id: "pose", label: "Pose", terms: ["laine de verre"], urls: [], pageCount: 5 },
    { id: "avis", label: "Avis clients", terms: ["garantie", "retour"], urls: [], pageCount: 2 },
  ],
  tone: 3,
  sources: [],
};

function checks(status: SeoCheck["status"]): SeoCheck[] {
  return SEO_CHECK_IDS.map((id) => ({ id, label: SEO_CHECK_LABELS[id], status, detail: `Conseil pour ${id}` }));
}

const SCORES: ContentScores = {
  content: {
    score: 72,
    perTopic: [
      { topicId: "pose", label: "Pose", score: 90, covered: true, termsFound: ["laine de verre"], termsMissing: [] },
      { topicId: "prix", label: "Prix et aides", score: 30, covered: false, termsFound: ["tarif"], termsMissing: ["devis"] },
    ],
  },
  seo: { score: 55, checks: checks("warn").map((c, i) => (i === 0 ? { ...c, status: "pass" as const } : i === 1 ? { ...c, status: "fail" as const } : c)) },
  readability: { index: 58, level: "fairly_hard", label: "Assez difficile", targetIndex: 62, topAverage: 64 },
  tone: {
    level: 2,
    label: "Familier",
    targetLevel: 3,
    farSentences: [{ text: "Franchement, c'est carrément top comme isolant, on adore ça.", level: 1, distance: 2 }],
  },
  topics: {
    sentences: [
      { start: 0, end: 10, text: "a", topicId: "pose" },
      { start: 11, end: 20, text: "b", topicId: "pose" },
      { start: 21, end: 30, text: "c", topicId: null },
    ],
    missingTopicIds: ["avis"],
  },
};

function render(overrides: Partial<Parameters<typeof ScoresPanel>[0]> = {}) {
  return html(
    createElement(ScoresPanel, {
      scores: SCORES,
      stats: { wordCount: 420, bodySentenceCount: 25 },
      brief: BRIEF,
      showTopics: true,
      onShowTopicsChange: () => undefined,
      ...overrides,
    }),
  );
}

describe("ScoresPanel", () => {
  it("sections dans l'ordre demandé", () => {
    const h = render();
    const order = ["Score de contenu", "SEO", "Lisibilité", "Ton", "Sujets surlignés", "Sujets manquants"].map((t) => h.indexOf(`>${t}</span>`));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(h).toContain("<details");
  });

  it("jauge : valeur, niveau en texte, tri des sujets du moins bien couvert au mieux", () => {
    const h = render();
    expect(h).toContain("Score de contenu : 72 sur 100, Bon");
    expect(h).toContain("Non couvert");
    expect(h).toContain("Couvert");
    expect(h.indexOf("Prix et aides")).toBeLessThan(h.indexOf(">Pose<"));
    expect(h).toContain("Trouvés : ");
    expect(h).toContain("Manquants : ");
  });

  it("SEO : dix contrôles avec statut en toutes lettres et conseil", () => {
    const h = render();
    expect(h).toContain("Validé");
    expect(h).toContain("À corriger");
    expect(h).toContain("À améliorer");
    expect(h).toContain("Conseil pour keyword_in_title");
    expect((h.match(/Conseil pour /g) ?? []).length).toBe(10);
    expect(h).toContain("1 sur 10 validé");
  });

  it("lisibilité : indice, niveau, top 10, indice visé, six niveaux, niveau actuel marqué", () => {
    const h = render();
    expect(h).toContain("Assez difficile");
    expect(h).toContain("Moyenne du top 10");
    expect(h).toContain("6 points plus difficile à lire que le top 10");
    expect((h.match(/aria-current="true"/g) ?? []).length).toBe(2);
    for (const label of ["Très facile", "Facile", "Assez facile", "Difficile", "Très difficile"]) expect(h).toContain(label);
  });

  it("lisibilité sans top 10 : tirets, pas de comparaison", () => {
    const h = render({ scores: { ...SCORES, readability: { ...SCORES.readability, topAverage: null, targetIndex: null } } });
    expect(h).not.toContain("que le top 10");
    expect(h).toContain("Indice visé");
    expect(h).toContain("—");
  });

  it("ton : écart, échelle de 5 crans, phrase éloignée cliquable avec texte complet en title", () => {
    const h = render();
    expect(h).toContain("1 niveau plus familier que visé");
    expect(h).toContain("Niveaux de ton");
    expect(h).toContain("Visé");
    expect(h).toContain("line-clamp-3");
    expect(h).toContain('title="Franchement, c&#x27;est carrément top comme isolant, on adore ça."');
    expect(h).toContain('type="button"');
  });

  it("sujets surlignés : interrupteur libellé, légende avec pastille et nombre de phrases", () => {
    const h = render();
    expect(h).toContain("Surligner les sujets dans le texte");
    expect(h).toContain('role="switch"');
    expect(h).toContain("checked");
    expect(h).toContain("2 phrases");
    expect(h).toContain("1 phrase");
    expect(h).toContain("Autres phrases");
    expect(h).toContain("background-color:#e69f00");
    expect(render({ showTopics: false })).not.toContain("checked");
  });

  it("sujets manquants : libellés et termes suggérés, ou message d'absence", () => {
    const h = render();
    expect(h).toContain("Avis clients");
    expect(h).toContain("Termes suggérés : garantie, retour");
    const none = render({ scores: { ...SCORES, topics: { ...SCORES.topics, missingTopicIds: [] } } });
    expect(none).toContain("Aucun sujet manquant");
  });

  it("note parfaite et note à zéro", () => {
    const perfect = render({ scores: { ...SCORES, content: { score: 100, perTopic: [] }, seo: { score: 100, checks: checks("pass") } } });
    expect(perfect).toContain("Score de contenu : 100 sur 100, Bon");
    expect(perfect).toContain("10 sur 10 validés");
    expect(perfect).toContain("Aucun sujet dans le brief");
    const zero = render({ scores: { ...SCORES, content: { score: 0, perTopic: [] }, seo: { score: 0, checks: checks("fail") } } });
    expect(zero).toContain("Score de contenu : 0 sur 100, Insuffisant");
    expect(zero).toContain("0 sur 10 validé");
  });

  it("cas vide : aucune phrase éloignée, aucun contrôle", () => {
    const h = render({
      scores: {
        content: { score: 0, perTopic: [] },
        seo: { score: 0, checks: [] },
        readability: { index: 0, level: "very_hard", label: "Très difficile", targetIndex: null, topAverage: null },
        tone: { level: 3, label: "Neutre", targetLevel: 3, farSentences: [] },
        topics: { sentences: [], missingTopicIds: [] },
      },
    });
    expect(h).toContain("Aucun contrôle disponible");
    expect(h).toContain("Aucune phrase ne s&#x27;écarte nettement du ton visé");
    expect(h).toContain("Conforme au ton visé");
    expect(h).toContain("Aucune phrase rattachée à un sujet");
  });

  it("scores nul : état vide, interrupteur conservé", () => {
    const h = render({ scores: null });
    expect(h).toContain("Les notes apparaissent dès que vous écrivez");
    expect(h).toContain("Surligner les sujets dans le texte");
    expect(h).not.toContain("Score de contenu");
  });

  it("mise à jour en cours : indicateur poli, valeurs conservées", () => {
    const h = render({ pending: true });
    expect(h).toContain("Mise à jour…");
    expect(h).toContain('aria-live="polite"');
    expect(h).toContain("Score de contenu : 72 sur 100");
    expect(render({ pending: false })).not.toContain("Mise à jour…");
  });

  it("aucune couleur claire en dur dans les classes, panneau contenu en largeur", () => {
    const h = render();
    expect(h).not.toMatch(/class="[^"]*(bg-white|text-black|bg-gray-|text-gray-)/);
    expect(h).toContain("max-w-full");
  });
});
