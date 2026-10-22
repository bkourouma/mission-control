/**
 * Comparaison d'un « terme » du brief (mot ou expression) à une suite de lemmes de contenu.
 *
 * - « phrase » : les lemmes du terme forment une sous-suite CONTIGUË (mots vides retirés des deux côtés,
 *   donc « assurance de voyage » correspond à « assurance voyage ») : crédit 1 ;
 * - « together » : tous les lemmes du terme sont présents, dans n'importe quel ordre : crédit 0,6
 *   (jamais pour un terme d'un seul lemme) ;
 * - « none » : crédit 0.
 */
import { normalizeWord } from "./normalize";
import { contentLemmas, lemmatize } from "./text";

export interface CompiledTerm {
  term: string;
  lemmas: string[];
}

/** Crédit accordé quand les mots du terme sont présents mais pas côte à côte. */
export const TOGETHER_CREDIT = 0.6;

export type TermMatchKind = "phrase" | "together" | "none";

const SPLIT_PARTS = /[^a-z0-9]+/;
const SINGLE_LETTER = /^[a-z]$/;

/** Repli pour un terme entièrement composé de mots vides (« pour tous ») : lemmes SANS filtrage. */
function lemmasKeepingStopwords(term: string): string[] {
  const lemmas: string[] = [];
  for (const part of normalizeWord(term).split(SPLIT_PARTS)) {
    if (part === "" || SINGLE_LETTER.test(part)) continue;
    lemmas.push(lemmatize(part));
  }
  return lemmas;
}

/** Prépare un terme ; `null` si aucun fragment exploitable (vide, ponctuation seule). */
export function compileTerm(term: string): CompiledTerm | null {
  let lemmas = contentLemmas(term);
  if (lemmas.length === 0) lemmas = lemmasKeepingStopwords(term);
  return lemmas.length === 0 ? null : { term, lemmas };
}

/** Indice de la première occurrence contiguë à partir de `from`, ou -1. */
function indexOfPhrase(lemmas: readonly string[], phrase: readonly string[], from: number): number {
  const size = phrase.length;
  const last = lemmas.length - size;
  const first = phrase[0];
  for (let i = from; i <= last; i++) {
    if (lemmas[i] !== first) continue;
    let k = 1;
    while (k < size && lemmas[i + k] === phrase[k]) k++;
    if (k === size) return i;
  }
  return -1;
}

export function matchTerm(lemmas: readonly string[], term: CompiledTerm): TermMatchKind {
  const wanted = term.lemmas;
  if (wanted.length === 0) return "none";
  if (indexOfPhrase(lemmas, wanted, 0) >= 0) return "phrase";
  if (wanted.length < 2) return "none";
  for (const lemma of wanted) if (!lemmas.includes(lemma)) return "none";
  return "together";
}

export function termCredit(lemmas: readonly string[], term: CompiledTerm): number {
  const kind = matchTerm(lemmas, term);
  if (kind === "phrase") return 1;
  return kind === "together" ? TOGETHER_CREDIT : 0;
}

/** Nombre d'occurrences contiguës NON chevauchantes des lemmes du terme. */
export function countPhrase(lemmas: readonly string[], term: CompiledTerm): number {
  const size = term.lemmas.length;
  if (size === 0) return 0;
  let count = 0;
  let from = 0;
  for (;;) {
    const at = indexOfPhrase(lemmas, term.lemmas, from);
    if (at < 0) return count;
    count++;
    from = at + size;
  }
}
