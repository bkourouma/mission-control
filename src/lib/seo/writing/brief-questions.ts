/**
 * Questions d'un brief : fusion des questions relevées dans Google et de celles proposées par l'IA (logique pure + lecture de `SeoPaaQuestion`).
 *
 * Ordre : questions ajoutées à la main (si fournies), puis Google d'abord (« Autres questions posées » du relevé en cours, puis celles déjà relevées pour ce mot-clé sur ce site,
 * les plus vues puis les plus récentes d'abord, puis les recherches associées), ensuite les questions proposées par l'IA.
 * Doublons : comparés sur le texte normalisé (casse, accents, espaces, ponctuation finale) ; l'entrée manuelle l'emporte sur Google, qui l'emporte sur l'IA.
 */
import type { BriefQuestion } from "./types";

/** Nombre maximal de questions (toutes origines) dans un brief fusionné. */
export const MAX_BRIEF_QUESTIONS = 20;
/** Longueur maximale d'une question, en caractères. */
export const MAX_QUESTION_CHARS = 300;

/** Forme de comparaison : sans accents, sans casse, espaces réduits, sans ponctuation en fin de texte. */
export function questionKey(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\s?!.…:;,]+$/u, "");
}

/** Texte nettoyé (espaces réduits, borné). Vide si rien d'exploitable. */
export function cleanQuestionText(text: string, max = MAX_QUESTION_CHARS): string {
  return text.replace(/\s+/g, " ").trim().slice(0, max).trim();
}

/** Question déjà relevée dans la base (table `SeoPaaQuestion`). */
export interface StoredPaaQuestion {
  question: string;
  seenCount: number;
  lastSeenAt: Date;
}

export interface MergeQuestionsInput {
  /** « Autres questions posées » du relevé de résultats en cours. */
  peopleAlsoAsk?: readonly string[];
  /** Questions déjà relevées pour ce mot-clé sur ce site. */
  stored?: readonly StoredPaaQuestion[];
  /** Recherches associées du relevé en cours. */
  relatedSearches?: readonly string[];
  /** Questions ajoutées à la main (origine « manual ») : placées en premier, elles l'emportent sur tout doublon. */
  manual?: readonly string[];
  /** Questions proposées par l'IA. */
  ai?: readonly string[];
  /** Borne totale (par défaut {@link MAX_BRIEF_QUESTIONS}). */
  limit?: number;
}

export interface MergedQuestions {
  questions: string[];
  questionDetails: BriefQuestion[];
}

/** Fusionne les sources dans l'ordre documenté en tête de fichier. Pure : ne modifie aucune entrée. */
export function mergeBriefQuestions(input: MergeQuestionsInput): MergedQuestions {
  const limit = input.limit ?? MAX_BRIEF_QUESTIONS;
  const details: BriefQuestion[] = [];
  const seen = new Set<string>();
  const push = (raw: string, origin: BriefQuestion["origin"], kind: BriefQuestion["kind"]) => {
    if (details.length >= limit) return;
    const text = cleanQuestionText(raw);
    const key = questionKey(text);
    if (!key || seen.has(key)) return;
    seen.add(key);
    details.push({ text, origin, kind });
  };

  for (const q of input.manual ?? []) push(q, "manual", "question");
  for (const q of input.peopleAlsoAsk ?? []) push(q, "google", "question");
  const stored = [...(input.stored ?? [])].sort((a, b) => b.seenCount - a.seenCount || b.lastSeenAt.getTime() - a.lastSeenAt.getTime());
  for (const s of stored) push(s.question, "google", "question");
  for (const r of input.relatedSearches ?? []) push(r, "google", "related_search");
  for (const q of input.ai ?? []) push(q, "ai", "question");

  return { questions: details.map((d) => d.text), questionDetails: details };
}

/**
 * Origine de chaque question d'un brief, alignée sur `questions`. Sans détail (brief antérieur) ou si le détail ne correspond pas
 * (texte différent à la même position), l'entrée est traitée comme proposée par l'IA.
 */
export function questionDetailsFor(questions: readonly string[], details: readonly BriefQuestion[] | undefined): BriefQuestion[] {
  return questions.map((text, i) => {
    const d = details?.[i];
    return d && d.text === text ? d : { text, origin: "ai", kind: "question" };
  });
}

/* -------------------------------------------------------------------------- */
/* Lecture de SeoPaaQuestion                                                   */
/* -------------------------------------------------------------------------- */

export interface PaaQuestionStore {
  list(p: { siteId: string; keyword: string }): Promise<StoredPaaQuestion[]>;
}

/** Nombre maximal de lignes lues dans la base (la fusion applique ensuite sa propre borne). */
const STORE_READ_LIMIT = 30;

/** Lecture Prisma (client importé à la première utilisation). `keyword` doit déjà être normalisé (minuscules, espaces simples). */
export function createPrismaPaaQuestionStore(): PaaQuestionStore {
  return {
    async list({ siteId, keyword }) {
      const { prisma } = await import("@/lib/db");
      return prisma.seoPaaQuestion.findMany({
        where: { siteId, keyword },
        orderBy: [{ seenCount: "desc" }, { lastSeenAt: "desc" }],
        take: STORE_READ_LIMIT,
        select: { question: true, seenCount: true, lastSeenAt: true },
      });
    },
  };
}

/** Questions déjà relevées ; table vide ou erreur de lecture → liste vide (ne fait jamais échouer le brief). */
export async function readStoredPaaQuestions(store: PaaQuestionStore, p: { siteId: string; keyword: string }): Promise<StoredPaaQuestion[]> {
  try {
    return await store.list(p);
  } catch {
    return [];
  }
}
