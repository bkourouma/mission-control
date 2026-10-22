import { describe, expect, it } from "vitest";
import {
  READABILITY_FORMULA,
  compareReadability,
  kandelMolesIndex,
  mergeReadabilityStats,
  scoreReadability,
  sentenceReadabilityStats,
} from "./readability";
import type { ReadabilityStats } from "./readability";
import { READABILITY_LEVELS, readabilityLevel } from "../types";
import type { ContentBrief, ReadabilityScore } from "../types";

function makeBrief(sourceCount: number, index = 59.5): ContentBrief {
  return {
    keyword: "assurance voyage",
    wordCount: { min: 800, target: 1200, max: 1600 },
    terms: [],
    questions: [],
    outline: [],
    readability: { index, level: readabilityLevel(index).id },
    topics: [],
    tone: 3,
    sources: Array.from({ length: sourceCount }, (_, i) => ({
      url: `https://exemple.test/page-${i}`,
      title: `Page ${i}`,
      wordCount: 1000,
      readAt: "2026-10-01T00:00:00.000Z",
    })),
  };
}

/** Découpe naïve en phrases (le vrai découpage est fait ailleurs) pour tester de bout en bout. */
function statsOfText(text: string): ReadabilityStats {
  const sentences = text.split(/(?<=[.!?])\s+/).filter((s) => s.trim().length > 0);
  return mergeReadabilityStats(sentences.map(sentenceReadabilityStats));
}

const SIMPLE_TEXT = `
La plage est belle en été. On y va tous les jours avec les enfants. Nous partons tôt le matin. Le soleil est déjà chaud.
Papa porte le grand parasol. Maman prend le sac et les jouets. Les petits courent vers la mer. Ils aiment jouer dans l'eau.
Vers midi, nous mangeons du pain et du fromage. Il y a aussi des fruits frais et du jus. On boit beaucoup d'eau fraîche.
Après le repas, je lis un livre sous le parasol. Ma sœur fait un château de sable. Mon frère cherche des coquillages.
Le soir, nous rentrons à la maison. Nous prenons une douche chaude. Puis nous dînons sur la terrasse. La nuit tombe doucement.
Le lendemain, il pleut un peu. Nous restons à la maison. Je joue aux cartes avec mon père. Maman fait un gâteau au chocolat.
Il sent très bon dans toute la cuisine. Les enfants aident à mettre la table. On rit beaucoup pendant le goûter.
Quand la pluie s'arrête, nous sortons faire un tour. L'air est doux et le ciel est clair. Nous voyons un bel arc-en-ciel.
Le dernier jour, nous disons au revoir à la plage. Nous avons passé de très bonnes vacances. Nous reviendrons bientôt.
`;

const DENSE_TEXT = `
Conformément aux dispositions de l'article 1792 du code civil relatives à la responsabilité décennale, l'entrepreneur demeure responsable de plein droit, envers le maître de l'ouvrage, des dommages compromettant la solidité de l'ouvrage ou le rendant impropre à sa destination, nonobstant l'existence d'éventuelles stipulations contractuelles contraires.
L'assureur, subrogé dans les droits de l'assuré postérieurement à l'indemnisation intégrale du sinistre, peut exercer contre le responsable du dommage les actions récursoires qui appartenaient à celui-ci, sous réserve que la déclaration préalable de l'événement garanti ait été transmise dans les délais réglementaires fixés par les conditions générales.
Les établissements d'enseignement supérieur dispensant des formations professionnalisantes sont tenus d'organiser l'accompagnement individualisé des étudiants en situation de handicap, notamment par l'aménagement raisonnable des modalités d'évaluation et par la mise à disposition d'équipements spécialisés conformément aux recommandations administratives applicables.
Toute modification substantielle des caractéristiques essentielles du contrat d'approvisionnement énergétique doit faire l'objet d'une notification écrite adressée au consommateur, accompagnée d'une information exhaustive relative aux conséquences financières prévisibles ainsi qu'aux possibilités de résiliation sans pénalité.
`;

describe("READABILITY_FORMULA", () => {
  it("documente la formule de Kandel et Moles", () => {
    expect(READABILITY_FORMULA).toBe("207 − 1,015 × (mots / phrases) − 73,6 × (syllabes / mots)");
  });
});

describe("sentenceReadabilityStats", () => {
  it("compte les mots et les syllabes d'une phrase", () => {
    expect(sentenceReadabilityStats("Le chat dort.")).toEqual({ words: 3, syllables: 3 });
    expect(sentenceReadabilityStats("Il mange du pain.")).toEqual({ words: 4, syllables: 4 });
    expect(sentenceReadabilityStats("Nous aimons la mer.")).toEqual({ words: 4, syllables: 5 });
  });

  it("traite l'apostrophe et le trait d'union comme un seul mot, et les nombres comme des mots", () => {
    expect(sentenceReadabilityStats("L’été arrive, peut-être en 2026.")).toEqual({ words: 5, syllables: 2 + 2 + 2 + 1 + 4 });
  });

  it("gère l'espace insécable, les majuscules et la ponctuation seule", () => {
    expect(sentenceReadabilityStats("Prix : 12 € !").words).toBe(2);
    expect(sentenceReadabilityStats("... — !")).toEqual({ words: 0, syllables: 0 });
    expect(sentenceReadabilityStats("")).toEqual({ words: 0, syllables: 0 });
  });
});

describe("mergeReadabilityStats", () => {
  it("additionne les mots et les syllabes, et compte une phrase par partie", () => {
    expect(
      mergeReadabilityStats([
        { words: 3, syllables: 3 },
        { words: 4, syllables: 4 },
        { words: 4, syllables: 5 },
      ]),
    ).toEqual({ sentences: 3, words: 11, syllables: 12 });
  });

  it("renvoie des totaux nuls sans partie", () => {
    expect(mergeReadabilityStats([])).toEqual({ sentences: 0, words: 0, syllables: 0 });
  });
});

describe("kandelMolesIndex", () => {
  it("applique la formule : 3 phrases courtes calculées à la main", () => {
    // 207 - 1,015 x (11 / 3) - 73,6 x (12 / 11) = 207 - 3,7217 - 80,2909 = 122,9874
    const stats = statsOfText("Le chat dort. Il mange du pain. Nous aimons la mer.");
    expect(stats).toEqual({ sentences: 3, words: 11, syllables: 12 });
    expect(kandelMolesIndex(stats)).toBeCloseTo(123.0, 1);
  });

  it("arrondit à une décimale", () => {
    // 207 - 1,015 x 10 - 73,6 x 1,5 = 86,45, arrondi à une décimale
    expect(kandelMolesIndex({ sentences: 2, words: 20, syllables: 30 })).toBeCloseTo(86.5, 1);
    // 207 - 1,015 x 12 - 73,6 x (18 / 12) = 207 - 12,18 - 110,4 = 84,42, arrondi à 84,4
    expect(kandelMolesIndex({ sentences: 1, words: 12, syllables: 18 })).toBe(84.4);
  });

  it("n'est pas borné à 0-100", () => {
    expect(kandelMolesIndex({ sentences: 1, words: 80, syllables: 200 })).toBeLessThan(0);
    expect(kandelMolesIndex({ sentences: 5, words: 5, syllables: 5 })).toBeGreaterThan(100);
  });

  it("renvoie 0 sans phrase ou sans mot", () => {
    expect(kandelMolesIndex({ sentences: 0, words: 0, syllables: 0 })).toBe(0);
    expect(kandelMolesIndex({ sentences: 3, words: 0, syllables: 0 })).toBe(0);
    expect(kandelMolesIndex({ sentences: 0, words: 10, syllables: 15 })).toBe(0);
    expect(kandelMolesIndex(statsOfText(""))).toBe(0);
  });

  it("donne un indice fini pour un seul mot", () => {
    const stats = statsOfText("Bonjour");
    expect(stats).toEqual({ sentences: 1, words: 1, syllables: 2 });
    expect(kandelMolesIndex(stats)).toBe(Math.round((207 - 1.015 - 147.2) * 10) / 10);
  });
});

describe("scoreReadability : niveaux", () => {
  // Phrases de 10 mots ; les syllabes sont choisies pour viser un indice précis.
  function statsForIndex(target: number): ReadabilityStats {
    // 207 - 10,15 - 73,6 x r = target avec r = syllabes / mots ; 100 mots -> syllabes = 100 x r
    const ratio = (207 - 10.15 - target) / 73.6;
    return { sentences: 10, words: 100, syllables: Math.round(ratio * 100 * 1000) / 1000 };
  }

  it("applique les seuils exacts du contrat", () => {
    const brief = makeBrief(0);
    for (const level of READABILITY_LEVELS.filter((l) => Number.isFinite(l.min))) {
      const atBound = scoreReadability(statsForIndex(level.min), brief);
      expect(atBound.level).toBe(level.id);
      const justBelow = scoreReadability(statsForIndex(level.min - 0.5), brief);
      expect(justBelow.level).not.toBe(level.id);
    }
  });

  it("reprend l'identifiant et le libellé de readabilityLevel", () => {
    const score = scoreReadability(statsForIndex(70), makeBrief(0));
    expect(score.index).toBeCloseTo(70, 0);
    expect(score.level).toBe("easy");
    expect(score.label).toBe("Facile");
  });

  it("couvre les six niveaux aux seuils 80, 70, 60, 50 et 30", () => {
    const expected: [number, string][] = [
      [85, "very_easy"],
      [80, "very_easy"],
      [75, "easy"],
      [70, "easy"],
      [65, "fairly_easy"],
      [60, "fairly_easy"],
      [55, "fairly_hard"],
      [50, "fairly_hard"],
      [40, "hard"],
      [30, "hard"],
      [29, "very_hard"],
      [0, "very_hard"],
    ];
    for (const [target, id] of expected) {
      expect(scoreReadability(statsForIndex(target), makeBrief(0)).level).toBe(id);
    }
  });

  it("donne un indice de 0 et le niveau très difficile pour un texte vide", () => {
    const score = scoreReadability(mergeReadabilityStats([]), makeBrief(3));
    expect(score.index).toBe(0);
    expect(score.level).toBe("very_hard");
    expect(score.label).toBe("Très difficile");
  });
});

describe("scoreReadability : cible du brief", () => {
  const stats = { sentences: 3, words: 11, syllables: 12 };

  it("reprend l'indice du brief quand il a des pages concurrentes", () => {
    const score = scoreReadability(stats, makeBrief(10, 59.5));
    expect(score.targetIndex).toBe(59.5);
    expect(score.topAverage).toBe(59.5);
  });

  it("ignore la valeur par défaut d'un brief sans page concurrente", () => {
    const score = scoreReadability(stats, makeBrief(0, 0));
    expect(score.targetIndex).toBeNull();
    expect(score.topAverage).toBeNull();
  });
});

describe("textes français réalistes", () => {
  it("classe un texte simple (phrases courtes, mots courants) en facile ou très facile", () => {
    const stats = statsOfText(SIMPLE_TEXT);
    expect(stats.words).toBeGreaterThan(150);
    const score = scoreReadability(stats, makeBrief(0));
    expect(["easy", "very_easy"]).toContain(score.level);
  });

  it("classe un texte administratif dense (phrases de plus de 30 mots) en difficile ou très difficile", () => {
    const stats = statsOfText(DENSE_TEXT);
    expect(stats.words / stats.sentences).toBeGreaterThan(30);
    const score = scoreReadability(stats, makeBrief(0));
    expect(["hard", "very_hard"]).toContain(score.level);
  });

  it("classe le texte simple plus lisible que le texte dense", () => {
    expect(kandelMolesIndex(statsOfText(SIMPLE_TEXT))).toBeGreaterThan(kandelMolesIndex(statsOfText(DENSE_TEXT)) + 30);
  });
});

describe("compareReadability", () => {
  function scoreWith(index: number, topAverage: number | null): ReadabilityScore {
    const level = readabilityLevel(index);
    return { index, level: level.id, label: level.label, targetIndex: topAverage, topAverage };
  }

  it("signale l'absence de pages concurrentes", () => {
    expect(compareReadability(scoreWith(60, null))).toEqual({
      status: null,
      message: "Le brief ne contient pas encore de pages concurrentes à comparer.",
    });
  });

  it("juge le texte équivalent dans une marge de 5 points", () => {
    const result = compareReadability(scoreWith(59.5, 59.5));
    expect(result.status).toBe("similar");
    expect(result.message).toBe("Votre texte est aussi lisible que les pages les mieux placées (indice 59,5 contre 59,5).");
    expect(compareReadability(scoreWith(64.5, 59.5)).status).toBe("similar");
    expect(compareReadability(scoreWith(54.5, 59.5)).status).toBe("similar");
  });

  it("juge le texte plus facile au-delà de 5 points d'avance", () => {
    const result = compareReadability(scoreWith(72.3, 59.5));
    expect(result.status).toBe("easier");
    expect(result.message).toContain("plus facile à lire");
    expect(result.message).toContain("indice 72,3 contre 59,5");
    expect(compareReadability(scoreWith(64.6, 59.5)).status).toBe("easier");
  });

  it("juge le texte plus difficile au-delà de 5 points de retard et conseille de raccourcir", () => {
    const result = compareReadability(scoreWith(41, 59.5));
    expect(result.status).toBe("harder");
    expect(result.message).toContain("plus difficile à lire");
    expect(result.message).toContain("indice 41,0 contre 59,5");
    expect(result.message).toContain("raccourcissez les phrases ou choisissez des mots plus courts.");
    expect(compareReadability(scoreWith(54.4, 59.5)).status).toBe("harder");
  });

  it("fonctionne de bout en bout avec un brief", () => {
    const score = scoreReadability(statsOfText(DENSE_TEXT), makeBrief(10, 59.5));
    expect(compareReadability(score).status).toBe("harder");
    const simple = scoreReadability(statsOfText(SIMPLE_TEXT), makeBrief(10, 59.5));
    expect(compareReadability(simple).status).toBe("easier");
  });
});
