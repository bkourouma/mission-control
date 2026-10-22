/**
 * Note de contenu : couverture des sujets du top 10 du brief, et sujet couvert par chaque phrase.
 *
 * Formule
 * -------
 * 1. Chaque sujet du brief a une liste de termes. Le poids d'un terme est
 *      DEFAULT_TERM_WEIGHT + (1 - DEFAULT_TERM_WEIGHT) x w
 *    où w (0 à 1) est le poids du terme de `brief.terms` qui a les mêmes lemmes (0 s'il est absent).
 * 2. Le crédit d'un terme dans le texte est le MEILLEUR crédit obtenu sur l'ensemble des phrases
 *    (voir `termCredit` : 1 si les mots se suivent, 0,6 s'ils sont présents dans le désordre, 0 sinon).
 * 3. Couverture d'un sujet = (Σ poids x crédit) / (Σ poids). Note du sujet =
 *      arrondi(min(100, 100 x couverture / TOPIC_FULL_COVERAGE)).
 *    Il suffit donc de couvrir 70 % du poids pour obtenir 100. Un sujet est « couvert » à partir de 50.
 * 4. Note globale = moyenne des notes de sujets pondérée par max(1, pageCount) (un sujet traité par 9 pages
 *    sur 10 compte plus qu'un sujet traité par 1 page), arrondie à l'entier.
 * 5. Brief sans sujet : la note globale est la couverture pondérée de `brief.terms` (même formule que 3).
 *
 * Exemple chiffré : un sujet a trois termes de poids 1,0 / 0,75 / 0,5 (total 2,25). Le texte contient le
 * premier tel quel (crédit 1), le deuxième dans le désordre (crédit 0,6) et pas le troisième.
 * Σ = 1 + 0,45 + 0 = 1,45 ; couverture = 1,45 / 2,25 = 0,644 ; note = 100 x 0,644 / 0,7 = 92.
 *
 * Phrase -> sujet (surlignage) : le sujet retenu est celui dont les termes présents dans la phrase pèsent
 * le plus lourd ; égalité : meilleure part du poids total du sujet, puis plus grand pageCount, puis rang.
 *
 * Mémoïsation : `compileBrief` garde le DERNIER résultat, clé = signature du brief. Calculer la signature
 * coûte peu, compiler (lemmatisation de tous les termes) coûte cher : l'appelant peut donc rappeler
 * `compileBrief` à chaque frappe, et recevra le même objet tant que le brief n'a pas changé.
 */
import type { ContentBrief, ContentScore, TopicScore } from "../types";
import { type CompiledTerm, compileTerm, termCredit } from "./terms";

/** Part pondérée de termes d'un sujet qui donne la note maximale. */
export const TOPIC_FULL_COVERAGE = 0.7;
/** Note à partir de laquelle un sujet est « couvert ». */
export const TOPIC_COVERED_MIN_SCORE = 50;
/** Poids d'un terme absent de `brief.terms`. */
export const DEFAULT_TERM_WEIGHT = 0.5;

/** Part du poids du brief ajoutée aux termes libres (brief sans sujet). */
const BRIEF_TERM_WEIGHT_SHARE = 0.5;
const MAX_SCORE = 100;
const FIELD_SEPARATOR = "\u0002";
const LIST_SEPARATOR = "\u0003";
const SECTION_SEPARATOR = "\u0004";

export interface CompiledTopicTerm {
  term: string;
  compiled: CompiledTerm;
  weight: number;
  /** Rang à plat, unique dans le brief compilé. */
  index: number;
}

export interface CompiledTopic {
  id: string;
  label: string;
  pageCount: number;
  terms: CompiledTopicTerm[];
  totalWeight: number;
}

export interface CompiledBrief {
  signature: string;
  topics: CompiledTopic[];
  briefTerms: CompiledTopicTerm[];
  termCount: number;
}

export interface SentenceBriefMatch {
  /** Crédit de chaque terme à plat (longueur `termCount`). */
  credits: number[];
  /** Rang du sujet retenu dans `compiled.topics`, -1 si aucun. */
  topicIndex: number;
  matchedWeight: number;
  matchedCount: number;
  ratio: number;
}

interface RawBriefTerm {
  term: string;
  compiled: CompiledTerm;
  weight: number;
}

/* -------------------------------------------------------------------------- */
/* Compilation                                                                 */
/* -------------------------------------------------------------------------- */

let lastCompiled: CompiledBrief | null = null;

function lemmaKey(compiled: CompiledTerm): string {
  return compiled.lemmas.join(" ");
}

function clampWeight(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

/** Signature déterministe : change si les sujets (id, libellé, termes, pages) ou `brief.terms` changent. */
function briefSignature(brief: ContentBrief): string {
  const topics = brief.topics.map((t) =>
    [t.id, t.label, t.pageCount, t.terms.join(LIST_SEPARATOR)].join(FIELD_SEPARATOR),
  );
  const terms = brief.terms.map((t) => `${t.term}${FIELD_SEPARATOR}${clampWeight(t.weight)}`);
  return `${topics.join(LIST_SEPARATOR)}${SECTION_SEPARATOR}${terms.join(LIST_SEPARATOR)}`;
}

/** Termes de `brief.terms` compilés et sans doublon (mêmes lemmes), avec leur poids brut (0 à 1). */
function compileBriefTerms(brief: ContentBrief): RawBriefTerm[] {
  const seen = new Map<string, RawBriefTerm>();
  for (const entry of brief.terms) {
    const compiled = compileTerm(entry.term);
    if (!compiled) continue;
    const key = lemmaKey(compiled);
    const weight = clampWeight(entry.weight);
    const known = seen.get(key);
    if (!known) seen.set(key, { term: entry.term, compiled, weight });
    else if (weight > known.weight) known.weight = weight;
  }
  return [...seen.values()];
}

/** Termes compilables et sans doublon d'un sujet ; à défaut, son libellé. */
function topicTerms(terms: readonly string[], label: string): CompiledTerm[] {
  const out: CompiledTerm[] = [];
  const seen = new Set<string>();
  for (const term of terms) {
    const compiled = compileTerm(term);
    if (!compiled) continue;
    const key = lemmaKey(compiled);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(compiled);
  }
  if (out.length > 0) return out;
  const fallback = compileTerm(label);
  return fallback ? [fallback] : [];
}

/** Prépare le brief pour la notation. Le dernier résultat est mémorisé (voir l'en-tête). */
export function compileBrief(brief: ContentBrief): CompiledBrief {
  const signature = briefSignature(brief);
  if (lastCompiled && lastCompiled.signature === signature) return lastCompiled;

  const rawBriefTerms = compileBriefTerms(brief);
  const weights = new Map<string, number>();
  for (const entry of rawBriefTerms) weights.set(lemmaKey(entry.compiled), entry.weight);

  let index = 0;
  const topics: CompiledTopic[] = brief.topics.map((topic) => {
    const terms: CompiledTopicTerm[] = [];
    let totalWeight = 0;
    for (const compiled of topicTerms(topic.terms, topic.label)) {
      const w = weights.get(lemmaKey(compiled)) ?? 0;
      const weight = DEFAULT_TERM_WEIGHT + (1 - DEFAULT_TERM_WEIGHT) * w;
      terms.push({ term: compiled.term, compiled, weight, index: index++ });
      totalWeight += weight;
    }
    return { id: topic.id, label: topic.label, pageCount: topic.pageCount, terms, totalWeight };
  });

  const briefTerms: CompiledTopicTerm[] = rawBriefTerms.map((entry) => ({
    term: entry.term,
    compiled: entry.compiled,
    weight: DEFAULT_TERM_WEIGHT + BRIEF_TERM_WEIGHT_SHARE * entry.weight,
    index: index++,
  }));

  lastCompiled = { signature, topics, briefTerms, termCount: index };
  return lastCompiled;
}

/* -------------------------------------------------------------------------- */
/* Phrase                                                                      */
/* -------------------------------------------------------------------------- */

interface BestTopic {
  weight: number;
  ratio: number;
  pageCount: number;
}

/** Vrai si le candidat bat strictement le meilleur actuel (l'égalité parfaite garde le plus petit rang). */
function beats(weight: number, ratio: number, pageCount: number, best: BestTopic): boolean {
  if (weight !== best.weight) return weight > best.weight;
  if (ratio !== best.ratio) return ratio > best.ratio;
  return pageCount > best.pageCount;
}

/** Crédit de chaque terme dans la phrase (lemmes de contenu) et sujet retenu pour la phrase. */
export function matchSentence(lemmas: readonly string[], compiled: CompiledBrief): SentenceBriefMatch {
  const credits = new Array<number>(compiled.termCount).fill(0);
  const result: SentenceBriefMatch = { credits, topicIndex: -1, matchedWeight: 0, matchedCount: 0, ratio: 0 };
  if (lemmas.length === 0 || compiled.termCount === 0) return result;

  for (const topic of compiled.topics) {
    for (const term of topic.terms) credits[term.index] = termCredit(lemmas, term.compiled);
  }
  for (const term of compiled.briefTerms) credits[term.index] = termCredit(lemmas, term.compiled);

  const best: BestTopic = { weight: 0, ratio: 0, pageCount: 0 };
  compiled.topics.forEach((topic, rank) => {
    let weight = 0;
    let count = 0;
    for (const term of topic.terms) {
      const credit = credits[term.index];
      if (credit > 0) {
        weight += term.weight * credit;
        count++;
      }
    }
    if (count === 0) return;
    const ratio = topic.totalWeight > 0 ? weight / topic.totalWeight : 0;
    if (result.topicIndex < 0 || beats(weight, ratio, topic.pageCount, best)) {
      result.topicIndex = rank;
      result.matchedWeight = weight;
      result.matchedCount = count;
      result.ratio = ratio;
      best.weight = weight;
      best.ratio = ratio;
      best.pageCount = topic.pageCount;
    }
  });
  return result;
}

/* -------------------------------------------------------------------------- */
/* Note                                                                        */
/* -------------------------------------------------------------------------- */

/** Meilleur crédit de chaque terme sur l'ensemble des phrases (0 s'il n'y en a aucune). */
function bestCredits(matches: readonly SentenceBriefMatch[], termCount: number): number[] {
  const best = new Array<number>(termCount).fill(0);
  for (const match of matches) {
    const credits = match.credits;
    const size = Math.min(termCount, credits.length);
    for (let i = 0; i < size; i++) if (credits[i] > best[i]) best[i] = credits[i];
  }
  return best;
}

function coverageScore(terms: readonly CompiledTopicTerm[], totalWeight: number, best: readonly number[]): number {
  if (totalWeight <= 0) return 0;
  let covered = 0;
  for (const term of terms) covered += term.weight * best[term.index];
  return Math.round(Math.min(MAX_SCORE, (MAX_SCORE * (covered / totalWeight)) / TOPIC_FULL_COVERAGE));
}

function scoreTopic(topic: CompiledTopic, best: readonly number[]): TopicScore {
  const score = coverageScore(topic.terms, topic.totalWeight, best);
  const termsFound: string[] = [];
  const termsMissing: string[] = [];
  for (const term of topic.terms) (best[term.index] > 0 ? termsFound : termsMissing).push(term.term);
  return {
    topicId: topic.id,
    label: topic.label,
    score,
    covered: score >= TOPIC_COVERED_MIN_SCORE,
    termsFound,
    termsMissing,
  };
}

export function aggregateContentScore(matches: readonly SentenceBriefMatch[], compiled: CompiledBrief): ContentScore {
  const best = bestCredits(matches, compiled.termCount);

  if (compiled.topics.length === 0) {
    const total = compiled.briefTerms.reduce((sum, term) => sum + term.weight, 0);
    return { score: coverageScore(compiled.briefTerms, total, best), perTopic: [] };
  }

  const perTopic = compiled.topics.map((topic) => scoreTopic(topic, best));
  let weighted = 0;
  let weights = 0;
  compiled.topics.forEach((topic, i) => {
    const w = Number.isFinite(topic.pageCount) ? Math.max(1, topic.pageCount) : 1;
    weighted += perTopic[i].score * w;
    weights += w;
  });
  return { score: Math.round(weighted / weights), perTopic };
}

/** Ids des sujets non couverts, dans l'ordre du brief. */
export function missingTopicIds(content: ContentScore): string[] {
  return content.perTopic.filter((topic) => !topic.covered).map((topic) => topic.topicId);
}
