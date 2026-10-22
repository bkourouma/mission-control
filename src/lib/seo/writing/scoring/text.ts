/**
 * Tokenisation française et lemmatisation LÉGÈRE, partagées par les modules de notes.
 *
 * - `tokenizeWords` : mêmes mots que `countWords` (../types) : « l'homme » et « peut-être » sont UN mot.
 * - `lemmatize` : règles de suffixes appliquées dans cet ordre, uniquement sur un fragment normalisé
 *   (voir ./normalize), sans apostrophe ni trait d'union, alphabétique et d'au moins 4 lettres :
 *     1. exceptions invariables (pays, corps, temps, prix, tapis…) : inchangées ;
 *     2. pluriels irréguliers : -eaux -> -eau, -yaux -> -yau, travaux -> travail, -aux -> -al (-eux inchangé) ;
 *     3. pluriel en -s retiré à partir de 4 lettres (5 pour -as / -os), sauf -ss, -us, -is, -ais, -ois ;
 *     4. une seule règle de féminin (la première qui convient) : -euse, -trice, -ive, -ienne, -onne,
 *        -elle, -ere, -ale, -ette, -nde, -nte, -rte, à partir de 6 lettres
 *        (5 pour -onne et -ere, afin de ramener « bonne » et « chere » à « bon » et « cher »).
 *   Le lemme n'est pas un mot de dictionnaire : il sert uniquement à comparer deux formes entre elles.
 * - `wordLemmas` / `contentLemmas` : lemmes de CONTENU (mots vides et lettres isolées écartés).
 *   « peut-être » donne [] car « peut » et « etre » sont des mots vides.
 */
import { normalizeWord } from "./normalize";
import { STOPWORDS } from "./stopwords";

export interface WordToken {
  /** Position UTF-16 du premier caractère. */
  start: number;
  /** Position UTF-16 qui suit le dernier caractère. */
  end: number;
  text: string;
}

/** Même motif que `countWords` (../types). */
const WORD_SOURCE = "[\\p{L}\\p{N}]+(?:['’-][\\p{L}\\p{N}]+)*";
const SPLIT_PARTS = /['-]+/;
const HAS_DIGIT = /\d/;
const ALPHA_ONLY = /^[a-z]+$/;
const SINGLE_LETTER = /^[a-z]$/;

const MEMO_LIMIT = 20_000;
const MIN_LETTERS = 4;
const MIN_LETTERS_AS_OS = 5;
const MIN_LETTERS_FEMININE = 6;
const MIN_LETTERS_ONNE = 5;
const MIN_LETTERS_ERE = 5;

/** Mots invariables terminés par s ou x (ou faux amis de la règle du pluriel) : renvoyés tels quels. */
const INVARIABLE = new Set([
  "pays", "bras", "corps", "temps", "tapis", "souris", "mois", "prix", "voix", "choix", "paris",
  "fois", "gras", "repas", "bois", "vers", "alors", "jamais", "plus", "moins", "sous", "sans",
  "tous", "nous", "vous", "puis", "apres", "depuis", "travers", "lors", "divers", "mais",
  "deux", "trois", "avis", "logis", "colis", "gens", "sens", "hors", "tres", "toujours",
  "cours", "concours", "discours", "secours", "parcours", "recours", "acces", "succes",
  "progres", "proces", "exces", "congres", "francais", "anglais", "faux", "taux", "chaux",
  "fils", "pres", "ainsi",
]);

/** Pluriels irréguliers en -aux dont le singulier n'est pas en -al. */
const IRREGULAR_PLURALS = new Map([
  ["travaux", "travail"],
  ["vitraux", "vitrail"],
  ["coraux", "corail"],
  ["emaux", "email"],
]);

/** Règles de féminin : [terminaison, remplacement, nombre minimal de lettres]. */
const FEMININE_RULES: ReadonlyArray<readonly [string, string, number]> = [
  ["euse", "eur", MIN_LETTERS_FEMININE],
  ["trice", "teur", MIN_LETTERS_FEMININE],
  ["ive", "if", MIN_LETTERS_FEMININE],
  ["ienne", "ien", MIN_LETTERS_FEMININE],
  ["onne", "on", MIN_LETTERS_ONNE],
  ["elle", "el", MIN_LETTERS_FEMININE],
  ["ere", "er", MIN_LETTERS_ERE],
  ["ale", "al", MIN_LETTERS_FEMININE],
  ["ette", "et", MIN_LETTERS_FEMININE],
  ["nde", "nd", MIN_LETTERS_FEMININE],
  ["nte", "nt", MIN_LETTERS_FEMININE],
  ["rte", "rt", MIN_LETTERS_FEMININE],
];

const lemmaMemo = new Map<string, string>();
const wordMemo = new Map<string, readonly string[]>();
const EMPTY: readonly string[] = [];

/** Découpe un texte en mots (mêmes mots que `countWords`), avec leurs positions UTF-16. */
export function tokenizeWords(text: string): WordToken[] {
  const tokens: WordToken[] = [];
  if (!text) return tokens;
  // Regex locale : le `lastIndex` d'une regex globale partagée serait un état caché.
  const pattern = new RegExp(WORD_SOURCE, "gu");
  let match = pattern.exec(text);
  while (match !== null) {
    const word = match[0];
    tokens.push({ start: match.index, end: match.index + word.length, text: word });
    match = pattern.exec(text);
  }
  return tokens;
}

/** Vrai si le fragment (déjà normalisé) est un mot vide. */
export function isStopword(normalizedPart: string): boolean {
  return STOPWORDS.has(normalizedPart);
}

function endsWithAny(word: string, endings: readonly string[]): boolean {
  for (const ending of endings) if (word.endsWith(ending)) return true;
  return false;
}

/** Étape pluriel : renvoie le fragment au singulier. */
function singular(word: string): string {
  if (word.endsWith("eaux") || word.endsWith("yaux")) return word.slice(0, -1);
  const irregular = IRREGULAR_PLURALS.get(word);
  if (irregular) return irregular;
  if (word.endsWith("aux")) return `${word.slice(0, -3)}al`;
  if (!word.endsWith("s")) return word;
  if (endsWithAny(word, ["ss", "us", "is", "ais", "ois"])) return word;
  const minimum = word.endsWith("as") || word.endsWith("os") ? MIN_LETTERS_AS_OS : MIN_LETTERS;
  return word.length >= minimum ? word.slice(0, -1) : word;
}

/** Étape féminin : première règle qui convient. */
function masculine(word: string): string {
  for (const [ending, replacement, minimum] of FEMININE_RULES) {
    if (word.length >= minimum && word.endsWith(ending)) {
      return word.slice(0, word.length - ending.length) + replacement;
    }
  }
  return word;
}

/** Lemmatisation légère d'un fragment déjà normalisé (voir l'en-tête pour les règles). */
export function lemmatize(normalizedPart: string): string {
  if (normalizedPart.length < MIN_LETTERS) return normalizedPart;
  const cached = lemmaMemo.get(normalizedPart);
  if (cached !== undefined) return cached;
  let lemma = normalizedPart;
  if (!HAS_DIGIT.test(normalizedPart) && ALPHA_ONLY.test(normalizedPart) && !INVARIABLE.has(normalizedPart)) {
    lemma = masculine(singular(normalizedPart));
  }
  if (lemmaMemo.size >= MEMO_LIMIT) lemmaMemo.clear();
  lemmaMemo.set(normalizedPart, lemma);
  return lemma;
}

function computeLemmas(word: string): readonly string[] {
  const normalized = normalizeWord(word);
  if (normalized === "aujourd'hui") return ["aujourdhui"];
  const lemmas: string[] = [];
  for (const part of normalized.split(SPLIT_PARTS)) {
    if (part === "" || SINGLE_LETTER.test(part) || isStopword(part)) continue;
    lemmas.push(lemmatize(part));
  }
  return lemmas;
}

function lemmasOf(word: string): readonly string[] {
  const cached = wordMemo.get(word);
  if (cached !== undefined) return cached;
  const lemmas = computeLemmas(word);
  const stored = lemmas.length === 0 ? EMPTY : lemmas;
  if (wordMemo.size >= MEMO_LIMIT) wordMemo.clear();
  wordMemo.set(word, stored);
  return stored;
}

/**
 * Lemmes de contenu d'un mot BRUT (accents, majuscules, apostrophes typographiques admis) :
 * découpe aux apostrophes et traits d'union, écarte mots vides et lettres isolées.
 * « aujourd'hui » est conservé d'un bloc.
 */
export function wordLemmas(word: string): string[] {
  return lemmasOf(word).slice();
}

/** Suite des lemmes de contenu de tout le texte, dans l'ordre, mots vides retirés. */
export function contentLemmas(text: string): string[] {
  const result: string[] = [];
  for (const token of tokenizeWords(text)) {
    for (const lemma of lemmasOf(token.text)) result.push(lemma);
  }
  return result;
}
