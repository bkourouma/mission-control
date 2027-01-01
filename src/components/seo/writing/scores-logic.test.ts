import { describe, expect, it } from "vitest";
import type { TopicScore } from "@/lib/seo/writing/types";
import {
  GAUGE_THRESHOLDS,
  MIN_WORDS_FOR_STYLE,
  arcLength,
  buildLegend,
  checkStatusLabel,
  checkStatusSymbol,
  checksSummary,
  clampScore,
  coverageLabel,
  formatIndex,
  gaugeLevel,
  nextSteps,
  readabilityComparison,
  readabilityCursor,
  readabilityLevelIndex,
  readabilityNotice,
  resolveTextStats,
  resolveMissingTopics,
  sentenceCountLabel,
  sortTopicsByScore,
  toneGapText,
  toneNotice,
  toneStepLabel,
  topicLabel,
} from "./scores-logic";

const brief = {
  topics: [
    { id: "prix", label: "Prix", terms: ["tarif", "devis"], urls: [], pageCount: 5 },
    { id: "delais", label: "Délais", terms: ["livraison"], urls: [], pageCount: 3 },
    { id: "avis", label: "Avis", terms: [], urls: [], pageCount: 2 },
  ],
};

function topic(topicId: string, score: number): TopicScore {
  return { topicId, label: topicId, score, covered: score >= 50, termsFound: [], termsMissing: [] };
}

describe("jauge", () => {
  it("seuils : 70 bon, 40 à améliorer, en dessous insuffisant", () => {
    expect(GAUGE_THRESHOLDS).toEqual({ good: 70, fair: 40 });
    expect(gaugeLevel(100)).toEqual({ tone: "ok", label: "Bon" });
    expect(gaugeLevel(70)).toEqual({ tone: "ok", label: "Bon" });
    expect(gaugeLevel(69)).toEqual({ tone: "warn", label: "À améliorer" });
    expect(gaugeLevel(40)).toEqual({ tone: "warn", label: "À améliorer" });
    expect(gaugeLevel(39)).toEqual({ tone: "bad", label: "Insuffisant" });
    expect(gaugeLevel(0)).toEqual({ tone: "bad", label: "Insuffisant" });
  });
  it("note bornée et arrondie, valeurs invalides à 0", () => {
    expect(clampScore(-5)).toBe(0);
    expect(clampScore(140)).toBe(100);
    expect(clampScore(55.6)).toBe(56);
    expect(clampScore(Number.NaN)).toBe(0);
    expect(gaugeLevel(Number.NaN).label).toBe("Insuffisant");
  });
  it("longueur de l'arc proportionnelle à la note", () => {
    expect(arcLength(0, 200)).toBe(0);
    expect(arcLength(50, 200)).toBe(100);
    expect(arcLength(100, 200)).toBe(200);
    expect(arcLength(250, 200)).toBe(200);
  });
});

describe("sujets", () => {
  it("tri du moins bien couvert au mieux couvert, stable à égalité", () => {
    const sorted = sortTopicsByScore([topic("a", 80), topic("b", 20), topic("c", 80), topic("d", 0)]);
    expect(sorted.map((t) => t.topicId)).toEqual(["d", "b", "a", "c"]);
  });
  it("ne modifie pas la liste d'origine et accepte le vide", () => {
    const input = [topic("a", 80), topic("b", 20)];
    sortTopicsByScore(input);
    expect(input.map((t) => t.topicId)).toEqual(["a", "b"]);
    expect(sortTopicsByScore([])).toEqual([]);
  });
  it("libellés de couverture", () => {
    expect(coverageLabel(true)).toBe("Couvert");
    expect(coverageLabel(false)).toBe("Non couvert");
  });
  it("libellé d'un sujet, identifiant à défaut", () => {
    expect(topicLabel(brief, "delais")).toBe("Délais");
    expect(topicLabel(brief, "inconnu")).toBe("inconnu");
  });
  it("sujets manquants avec termes suggérés", () => {
    expect(resolveMissingTopics(brief, ["prix", "fantome"])).toEqual([
      { id: "prix", label: "Prix", terms: ["tarif", "devis"] },
      { id: "fantome", label: "fantome", terms: [] },
    ]);
    expect(resolveMissingTopics(brief, [])).toEqual([]);
  });
  it("légende : comptage par sujet dans l'ordre du brief, autres phrases à la fin", () => {
    const legend = buildLegend(brief, [
      { topicId: "delais" },
      { topicId: "prix" },
      { topicId: "delais" },
      { topicId: null },
      { topicId: "inconnu" },
    ]);
    expect(legend).toEqual([
      { topicId: "prix", label: "Prix", count: 1 },
      { topicId: "delais", label: "Délais", count: 2 },
      { topicId: null, label: "Autres phrases", count: 2 },
    ]);
  });
  it("légende vide sans phrase", () => {
    expect(buildLegend(brief, [])).toEqual([]);
    expect(buildLegend({ topics: [] }, [{ topicId: null }])).toEqual([{ topicId: null, label: "Autres phrases", count: 1 }]);
  });
  it("pluriel des phrases", () => {
    expect(sentenceCountLabel(0)).toBe("0 phrases");
    expect(sentenceCountLabel(1)).toBe("1 phrase");
    expect(sentenceCountLabel(4)).toBe("4 phrases");
  });
});

describe("contrôles SEO", () => {
  it("statuts en toutes lettres et symboles", () => {
    expect(checkStatusLabel("pass")).toBe("Validé");
    expect(checkStatusLabel("warn")).toBe("À améliorer");
    expect(checkStatusLabel("fail")).toBe("À corriger");
    expect(checkStatusSymbol("pass")).toBe("✓");
    expect(checkStatusSymbol("warn")).toBe("!");
    expect(checkStatusSymbol("fail")).toBe("✕");
  });
  it("résumé des contrôles validés", () => {
    expect(checksSummary([])).toBe("0 sur 0 validé");
    expect(checksSummary([{ status: "pass" }, { status: "fail" }])).toBe("1 sur 2 validé");
    expect(checksSummary([{ status: "pass" }, { status: "pass" }, { status: "warn" }])).toBe("2 sur 3 validés");
  });
});

describe("lisibilité", () => {
  it("rang du niveau dans l'échelle", () => {
    expect(readabilityLevelIndex("very_easy")).toBe(0);
    expect(readabilityLevelIndex("fairly_hard")).toBe(3);
    expect(readabilityLevelIndex("very_hard")).toBe(5);
  });
  it("position du curseur bornée à 0-100", () => {
    expect(readabilityCursor(62.4)).toBe(62);
    expect(readabilityCursor(-20)).toBe(0);
    expect(readabilityCursor(130)).toBe(100);
  });
  it("comparaison avec le top 10", () => {
    expect(readabilityComparison(65, 60)).toBe("5 points plus facile à lire que le top 10");
    expect(readabilityComparison(59, 60)).toBe("1 point plus difficile à lire que le top 10");
    expect(readabilityComparison(60, 60)).toBe("Au même niveau que le top 10");
    expect(readabilityComparison(60, null)).toBeNull();
  });
  it("indice formaté", () => {
    expect(formatIndex(61.7)).toBe("62");
    expect(formatIndex(Number.NaN)).toBe("—");
  });
});

describe("ton", () => {
  it("message d'écart", () => {
    expect(toneGapText(3, 3)).toBe("Conforme au ton visé");
    expect(toneGapText(2, 3)).toBe("1 niveau plus familier que visé");
    expect(toneGapText(1, 4)).toBe("3 niveaux plus familier que visé");
    expect(toneGapText(5, 4)).toBe("1 niveau plus soutenu que visé");
    expect(toneGapText(5, 2)).toBe("3 niveaux plus soutenu que visé");
  });
  it("libellé de cran", () => {
    expect(toneStepLabel(1)).toBe("Très familier");
    expect(toneStepLabel(4)).toBe("Soutenu");
    expect(toneStepLabel(99)).toBe("Neutre");
  });
});

describe("texte trop court pour la lisibilité et le ton", () => {
  it("moins de 20 mots : message qui demande d'écrire davantage", () => {
    expect(MIN_WORDS_FOR_STYLE).toBe(20);
    expect(readabilityNotice({ wordCount: 0, bodySentenceCount: 0 })).toBe("Écrivez au moins 20 mots pour mesurer la lisibilité.");
    expect(readabilityNotice({ wordCount: 19, bodySentenceCount: 2 })).toContain("Écrivez au moins 20 mots");
    expect(toneNotice({ wordCount: 5, bodySentenceCount: 1 })).toBe("Écrivez au moins 20 mots pour estimer le ton.");
  });
  it("assez de mots mais seulement des titres : message dédié", () => {
    expect(readabilityNotice({ wordCount: 40, bodySentenceCount: 0 })).toContain("hors titres");
    expect(toneNotice({ wordCount: 40, bodySentenceCount: 0 })).toContain("hors titres");
  });
  it("texte suffisant : aucun message", () => {
    expect(readabilityNotice({ wordCount: 20, bodySentenceCount: 1 })).toBeNull();
    expect(toneNotice({ wordCount: 300, bodySentenceCount: 20 })).toBeNull();
  });
  it("statistiques du moteur prioritaires, sinon estimées à partir des phrases des notes", () => {
    const scores = {
      topics: {
        sentences: [
          { start: 0, end: 10, text: "Une phrase de cinq mots.", topicId: null },
          { start: 11, end: 20, text: "Et une autre.", topicId: null },
        ],
        missingTopicIds: [],
      },
    };
    expect(resolveTextStats(scores)).toEqual({ wordCount: 8, bodySentenceCount: 2 });
    expect(resolveTextStats(scores, { wordCount: 100, bodySentenceCount: 7 })).toEqual({ wordCount: 100, bodySentenceCount: 7 });
  });
});

describe("nextSteps", () => {
  const stepsBrief = { topics: [{ id: "t1", label: "Tarifs", terms: [] }, { id: "t2", label: "Délais", terms: [] }] } as unknown as Parameters<typeof nextSteps>[1];
  const scoresOf = (checks: { status: "ok" | "warn" | "fail"; label: string }[], missingTopicIds: string[]) =>
    ({ seo: { checks }, topics: { missingTopicIds } }) as unknown as Parameters<typeof nextSteps>[0];

  it("échecs d'abord, puis sujets oubliés, puis contrôles à parfaire, trois au plus", () => {
    const scores = scoresOf(
      [
        { status: "warn", label: "Longueur" },
        { status: "fail", label: "Titre" },
        { status: "ok", label: "Liens" },
      ],
      ["t1", "t2"],
    );
    expect(nextSteps(scores, stepsBrief)).toEqual(["À corriger : Titre", "Sujet à traiter : Tarifs", "Sujet à traiter : Délais"]);
  });

  it("complète avec les contrôles à parfaire", () => {
    expect(nextSteps(scoresOf([{ status: "warn", label: "Longueur" }], ["t2"]), stepsBrief)).toEqual([
      "Sujet à traiter : Délais",
      "À améliorer : Longueur",
    ]);
  });

  it("rien à faire : liste vide", () => {
    expect(nextSteps(scoresOf([{ status: "ok", label: "Titre" }], []), stepsBrief)).toEqual([]);
  });
});
