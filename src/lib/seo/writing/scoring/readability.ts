/**
 * Lisibilité d'un texte français : indice de Kandel et Moles (1958), adaptation française de l'indice de Flesch.
 *
 *   207 − 1,015 × (mots / phrases) − 73,6 × (syllabes / mots)
 *
 * L'indice est arrondi à une décimale et n'est pas borné (il peut sortir de 0-100). Les niveaux viennent du contrat
 * (`READABILITY_LEVELS`). La cible est la lisibilité moyenne du top 10 portée par le brief.
 */

import { countSyllables } from "./syllables";
import { readabilityLevel } from "../types";
import type { ContentBrief, ReadabilityScore } from "../types";

export interface ReadabilityStats {
  sentences: number;
  words: number;
  syllables: number;
}

export type ReadabilityComparison = "easier" | "similar" | "harder" | null;

export const READABILITY_FORMULA = "207 − 1,015 × (mots / phrases) − 73,6 × (syllabes / mots)";

const WORD_PATTERN = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;
const SIMILAR_TOLERANCE = 5;
const NO_SOURCES_MESSAGE = "Le brief ne contient pas encore de pages concurrentes à comparer.";
const SHORTEN_ADVICE = "raccourcissez les phrases ou choisissez des mots plus courts.";

/** Mots et syllabes d'une phrase (un mot = un jeton, les nombres comptent comme des mots). */
export function sentenceReadabilityStats(sentenceText: string): { words: number; syllables: number } {
  let words = 0;
  let syllables = 0;
  for (const match of sentenceText.matchAll(WORD_PATTERN)) {
    words += 1;
    syllables += countSyllables(match[0]);
  }
  return { words, syllables };
}

/** Additionne les statistiques de plusieurs phrases ; le nombre de phrases est le nombre de parties. */
export function mergeReadabilityStats(parts: readonly { words: number; syllables: number }[]): ReadabilityStats {
  let words = 0;
  let syllables = 0;
  for (const part of parts) {
    words += part.words;
    syllables += part.syllables;
  }
  return { sentences: parts.length, words, syllables };
}

/** Indice de Kandel et Moles à une décimale ; 0 sans phrase ni mot. */
export function kandelMolesIndex(stats: ReadabilityStats): number {
  if (stats.sentences <= 0 || stats.words <= 0) return 0;
  const value = 207 - 1.015 * (stats.words / stats.sentences) - 73.6 * (stats.syllables / stats.words);
  return Math.round(value * 10) / 10 || 0;
}

export function scoreReadability(stats: ReadabilityStats, brief: ContentBrief): ReadabilityScore {
  const index = kandelMolesIndex(stats);
  const level = readabilityLevel(index);
  const reference = brief.sources.length > 0 ? brief.readability.index : null;
  return { index, level: level.id, label: level.label, targetIndex: reference, topAverage: reference };
}

function formatIndex(value: number): string {
  return value.toFixed(1).replace(".", ",");
}

/** Compare l'indice du texte à celui du top 10 (écart toléré : 5 points). */
export function compareReadability(score: ReadabilityScore): { status: ReadabilityComparison; message: string } {
  if (score.topAverage === null) return { status: null, message: NO_SOURCES_MESSAGE };
  const figures = `(indice ${formatIndex(score.index)} contre ${formatIndex(score.topAverage)})`;
  const gap = score.index - score.topAverage;
  if (gap > SIMILAR_TOLERANCE) {
    return { status: "easier", message: `Votre texte est plus facile à lire que les pages les mieux placées ${figures}.` };
  }
  if (gap < -SIMILAR_TOLERANCE) {
    return {
      status: "harder",
      message: `Votre texte est plus difficile à lire que les pages les mieux placées ${figures} ; ${SHORTEN_ADVICE}`,
    };
  }
  return { status: "similar", message: `Votre texte est aussi lisible que les pages les mieux placées ${figures}.` };
}
