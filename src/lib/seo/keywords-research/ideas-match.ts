/**
 * Filtrage LOCAL des idées de mots-clés selon le mode de recherche. Module pur.
 *
 * Normalisation commune (`tokenizeForMatch`) : minuscules, accents retirés, apostrophes et traits d'union remplacés par
 * des espaces, ponctuation retirée. Les mots vides (« le », « de », « l »...) ne sont PAS retirés.
 *
 * Règle de chaque mode, comparée au mot-clé de départ :
 *  - Large (`broad`) : l'idée contient TOUS les mots du départ, dans n'importe quel ordre, autres mots permis.
 *  - Expression (`phrase`) : les mots du départ apparaissent à la suite et dans l'ordre dans l'idée, autres mots permis
 *    avant ou après.
 *  - Exacte (`exact`) : même suite de mots que le départ, sans mot en plus ni en moins (accents et casse ignorés).
 *  - Questions (`questions`) : l'idée commence par un mot interrogatif de `QUESTION_WORDS` et contient au moins un mot
 *    SIGNIFICATIF du départ. Pour cette seule condition, les mots vides français (`isFrenchStopword`, qui couvre « l »,
 *    « d », « qu », « n », « j »...) et les lettres isolées du départ sont ignorés : « l'assurance » se réduit à
 *    « assurance », et « comment faire l'amour » n'est plus accepté à cause du « l ». Si le départ ne garde aucun mot
 *    significatif (« le de la »), le mode ne retient rien.
 *  - Associés et suggestions (`related`, `suggestions`) : aucun filtre local, toujours vrai.
 *
 * Tolérance du pluriel (Large, Expression et Questions seulement) : deux mots sont égaux s'ils sont identiques ou ne
 * diffèrent que par un « s » final (« chaussure » ~ « chaussures »), pour les mots de plus de 3 lettres. Les pluriels en
 * « x » et les formes irrégulières ne sont pas gérés. Le mode Exacte ne tolère aucune variante.
 * Un mot-clé de départ sans aucun mot exploitable ne correspond à aucun mode strict (large, expression, exacte, questions).
 */
import { QUESTION_WORDS } from "./cost";
import { isFrenchStopword } from "./french-stem";
import type { IdeaMode, KeywordIdea } from "./types";

/** Mots d'un texte, comparables entre eux (voir la règle en tête de fichier). */
export function tokenizeForMatch(text: string): string[] {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/['’‘`\-‐‑–—]/g, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .split(/\s+/)
    .filter((w) => w !== "");
}

/** Singulier approximatif : retire un « s » final des mots de plus de 3 lettres. */
function singular(word: string): string {
  return word.length > 3 && word.endsWith("s") ? word.slice(0, -1) : word;
}

function sameWord(a: string, b: string): boolean {
  return a === b || singular(a) === singular(b);
}

/** Mots interrogatifs, déjà découpés (« est-ce que » → est, ce, que). */
const QUESTION_PREFIXES: readonly string[][] = QUESTION_WORDS.map((w) => tokenizeForMatch(w));

function startsWithQuestionWord(words: string[]): boolean {
  return QUESTION_PREFIXES.some((prefix) => prefix.length > 0 && prefix.length <= words.length && prefix.every((p, i) => words[i] === p));
}

/** Mots du départ qui comptent pour le mode questions : ni mot vide, ni lettre isolée. */
function significantWords(words: string[]): string[] {
  return words.filter((w) => !/^\p{L}$/u.test(w) && !isFrenchStopword(w));
}

function containsAllWords(seed: string[], idea: string[]): boolean {
  return seed.every((s) => idea.some((w) => sameWord(s, w)));
}

function containsPhrase(seed: string[], idea: string[]): boolean {
  for (let start = 0; start + seed.length <= idea.length; start++) {
    if (seed.every((s, i) => sameWord(s, idea[start + i]))) return true;
  }
  return false;
}

export function ideaMatchesMode(mode: IdeaMode, seed: string, keyword: string): boolean {
  if (mode === "related" || mode === "suggestions") return true;
  const seedWords = tokenizeForMatch(seed);
  if (seedWords.length === 0) return false;
  const words = tokenizeForMatch(keyword);
  switch (mode) {
    case "broad":
      return containsAllWords(seedWords, words);
    case "phrase":
      return containsPhrase(seedWords, words);
    case "exact":
      return seedWords.length === words.length && seedWords.every((s, i) => s === words[i]);
    case "questions":
      if (!startsWithQuestionWord(words)) return false;
      return significantWords(seedWords).some((s) => words.some((w) => sameWord(s, w)));
  }
}

/** Idées qui répondent au mode, dans l'ordre d'origine ; le tableau reçu n'est pas modifié. */
export function filterIdeasByMode(mode: IdeaMode, seed: string, ideas: KeywordIdea[]): KeywordIdea[] {
  return ideas.filter((idea) => ideaMatchesMode(mode, seed, idea.keyword));
}
