/**
 * Estimation du ton d'un texte français sur 5 niveaux (1 très familier, 2 familier, 3 neutre, 4 soutenu,
 * 5 très soutenu). Heuristique locale et déterministe, sans service externe.
 *
 * Pour une phrase : raw = 3 + somme des ajustements du tableau ci-dessous, borné à [1, 5]. Le niveau est raw
 * arrondi à l'entier le plus proche. Une phrase de moins de 3 mots vaut 3, sauf marqueur fort (émoji ou
 * émoticône : -1,0 ; argot fort : -1,3), pour ne pas faire bruiter les titres.
 *
 * | Signal                                                               | Ajustement                      |
 * |----------------------------------------------------------------------|---------------------------------|
 * | Tutoiement (tu, toi, ton, ta, tes, te, t'...)                        | -1,0 une fois                   |
 * | Vouvoiement (vous, votre, vos)                                       | +0,4 une fois                   |
 * | Lexique familier (mot ou expression distincts)                       | -0,9 chacun, plafond -2,5       |
 * | Argot fort (sous-liste du lexique familier)                          | -1,3 chacun au lieu de -0,9     |
 * | Négation sans « ne » (pas, rien, jamais, plus en fin de phrase)      | -0,6 une fois                   |
 * | Point d'exclamation                                                  | -0,5 chacun, plafond -1,0       |
 * | « ?! », « !! », « ?? », points de suspension                         | -0,4 une fois                   |
 * | Émoji ou émoticône                                                   | -1,0 une fois                   |
 * | Mot de 6 lettres ou plus tout en majuscules (phrase non titrée)      | -0,4 une fois                   |
 * | Lexique soutenu (mot ou expression distincts)                        | +0,8 chacun, plafond +2,5       |
 * | Longueur : 6 mots ou moins / 7 à 24 / 25 à 32 / plus de 32           | -0,3 / 0 / +0,4 / +0,8          |
 * | Subordonnants et relatifs : 2 / 3 ou plus                            | +0,4 / +0,7                     |
 * | Longueur moyenne des mots : plus de 6,6 lettres / moins de 4,2       | +0,4 / -0,3                     |
 *
 * Pour un texte : le niveau est celui de la moyenne des raw pondérée par le nombre de mots. Les phrases
 * éloignées du ton visé (au moins un niveau d'écart, phrases de 3 mots ou plus) sont triées par écart de
 * niveau, puis par écart brut, puis par ordre d'apparition.
 */

import { normalizeText } from "./normalize";
import { FAMILIAR_PHRASES, FAMILIAR_WORDS, FORMAL_PHRASES, FORMAL_WORDS, STRONG_SLANG_WORDS } from "./tone-lexicon";
import type { ToneLevel, ToneScore, ToneSentence } from "../types";
import { toneLabel } from "../types";

export interface SentenceTone {
  /** Valeur continue bornée à [1, 5]. */
  raw: number;
  level: ToneLevel;
  words: number;
}

/** Nombre maximal de phrases éloignées remontées. */
export const FAR_SENTENCES_MAX = 5;

const BASE_RAW = 3;
const MIN_RAW = 1;
const MAX_RAW = 5;
const MIN_WORDS = 3;

const TUTOIEMENT = -1.0;
const VOUVOIEMENT = 0.4;
const FAMILIAR_WEIGHT = -0.9;
const SLANG_WEIGHT = -1.3;
const FAMILIAR_CAP = -2.5;
const FORMAL_WEIGHT = 0.8;
const FORMAL_CAP = 2.5;
const NEGATION_NO_NE = -0.6;
const EXCLAMATION = -0.5;
const EXCLAMATION_CAP = -1.0;
const EXPRESSIVE_PUNCTUATION = -0.4;
const EMOJI = -1.0;
const SHOUTING = -0.4;
const SHOUTING_MIN_LETTERS = 6;
const LENGTH_SHORT_MAX = 6;
const LENGTH_LONG_MIN = 25;
const LENGTH_VERY_LONG_MIN = 33;
const LENGTH_SHORT = -0.3;
const LENGTH_LONG = 0.4;
const LENGTH_VERY_LONG = 0.8;
const SUBORDINATES_TWO = 0.4;
const SUBORDINATES_MANY = 0.7;
const LONG_WORDS_MIN_AVERAGE = 6.6;
const SHORT_WORDS_MAX_AVERAGE = 4.2;
const LONG_WORDS = 0.4;
const SHORT_WORDS = -0.3;

const WORD_PATTERN = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;
const EMOJI_PATTERN = /[\u{1F000}-\u{1FAFF}☀-➿⭐❤]/u;
const EMOTICON_PATTERN = /(?:^|[\s(])(?:[:;=]['-]?[)(DPpOo|/\\*]|[xX]D)(?=$|[\s.,!?)])/;
const DOUBLE_PUNCTUATION_PATTERN = /\?!|!\?|!!|\?\?|\.{3,}|…/;
const WHERE_PATTERN = /(?:^|[^\p{L}])où(?![\p{L}])/giu;

const SUBORDINATORS: ReadonlySet<string> = new Set(["qui", "que", "dont", "lorsque", "puisque", "quoique"]);
const ELIDED_SUBORDINATORS = ["qu'", "lorsqu'", "puisqu'", "quoiqu'"];
const TU_WORDS: ReadonlySet<string> = new Set(["tu", "toi", "ton", "ta", "tes", "te"]);
const WORDS_BEFORE_NOUN_TON: ReadonlySet<string> = new Set(["le", "un", "ce", "du", "au", "quel", "sur"]);
const VOUS_WORDS: ReadonlySet<string> = new Set(["vous", "votre", "vos"]);
const NEGATION_WORDS: ReadonlySet<string> = new Set(["pas", "rien", "jamais"]);
const IL_WORDS: ReadonlySet<string> = new Set(["il", "qu'il", "s'il", "lorsqu'il"]);

/** Niveau le plus proche d'une valeur continue, borné à 1..5. */
export function toneFromRaw(raw: number): ToneLevel {
  if (!Number.isFinite(raw)) return BASE_RAW;
  return Math.min(MAX_RAW, Math.max(MIN_RAW, Math.round(raw))) as ToneLevel;
}

function clampRaw(raw: number): number {
  return Math.min(MAX_RAW, Math.max(MIN_RAW, raw));
}

/** Entrée du lexique correspondant au mot (ou à son pluriel en « -s »), sinon null. */
function lexiconKey(token: string, lexicon: ReadonlySet<string>): string | null {
  if (lexicon.has(token)) return token;
  if (token.length > 3 && token.endsWith("s") && lexicon.has(token.slice(0, -1))) return token.slice(0, -1);
  return null;
}

/** Entrées du lexique pour un mot, y compris la partie après l'apostrophe et les parties d'un trait d'union. */
function lexiconKeys(token: string, lexicon: ReadonlySet<string>): string[] {
  const direct = lexiconKey(token, lexicon);
  if (direct) return [direct];
  const keys: string[] = [];
  const apostrophe = token.indexOf("'");
  if (apostrophe > 0) {
    const key = lexiconKey(token.slice(apostrophe + 1), lexicon);
    if (key) keys.push(key);
  }
  if (token.includes("-")) {
    for (const part of token.split("-")) {
      const key = lexiconKey(part, lexicon);
      if (key) keys.push(key);
    }
  }
  return keys;
}

/** Contractions orales : « faut » sans « il » et « y a » sans « il » (« il y a » est neutre). */
function isSpokenForm(tokens: readonly string[], index: number): boolean {
  const token = tokens[index];
  if (token === "faut") return !IL_WORDS.has(tokens[index - 1] ?? "");
  if (token === "a" && tokens[index - 1] === "y") return !IL_WORDS.has(tokens[index - 2] ?? "");
  return false;
}

/** Expressions du lexique présentes dans la phrase normalisée (texte entouré d'espaces). */
function phraseHits(padded: string, phrases: readonly string[]): string[] {
  return phrases.filter((phrase) => padded.includes(` ${phrase} `));
}

function usesTutoiement(tokens: readonly string[]): boolean {
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (TU_WORDS.has(token)) {
      if (token === "ton" && WORDS_BEFORE_NOUN_TON.has(tokens[i - 1] ?? "")) continue;
      return true;
    }
    if (token.startsWith("t'") && token.length > 2) return true;
    if (token.includes("-") && /-(?:tu|toi|te)$/.test(token)) return true;
  }
  return false;
}

function usesVouvoiement(tokens: readonly string[]): boolean {
  return tokens.some((token) => VOUS_WORDS.has(token) || token.endsWith("-vous"));
}

function hasNegationWithoutNe(tokens: readonly string[]): boolean {
  if (tokens.some((token) => token === "ne" || token.startsWith("n'"))) return false;
  if (tokens.some((token) => NEGATION_WORDS.has(token))) return true;
  return tokens.length > 1 && tokens[tokens.length - 1] === "plus";
}

function countSubordinates(tokens: readonly string[], lowered: string): number {
  let count = 0;
  for (const token of tokens) {
    if (SUBORDINATORS.has(token) || ELIDED_SUBORDINATORS.some((prefix) => token.startsWith(prefix))) count++;
  }
  return count + (lowered.match(WHERE_PATTERN)?.length ?? 0);
}

/** Vrai si un mot de 6 lettres ou plus est tout en majuscules dans une phrase qui n'est pas entièrement en majuscules. */
function hasShouting(originalWords: readonly string[]): boolean {
  let shouted = false;
  let mixed = false;
  for (const word of originalWords) {
    if (!/\p{L}/u.test(word) || /\p{N}/u.test(word)) continue;
    const upper = word === word.toUpperCase();
    if (!upper) mixed = true;
    else if (word.length >= SHOUTING_MIN_LETTERS) shouted = true;
  }
  return shouted && mixed;
}

function familiarScore(tokens: readonly string[], padded: string): number {
  const hits = new Map<string, number>();
  tokens.forEach((token, index) => {
    for (const key of lexiconKeys(token, FAMILIAR_WORDS)) {
      hits.set(key, STRONG_SLANG_WORDS.has(key) ? SLANG_WEIGHT : FAMILIAR_WEIGHT);
    }
    if (isSpokenForm(tokens, index)) hits.set(`oral:${token}`, FAMILIAR_WEIGHT);
  });
  for (const phrase of phraseHits(padded, FAMILIAR_PHRASES)) hits.set(`expr:${phrase}`, FAMILIAR_WEIGHT);
  let total = 0;
  for (const weight of hits.values()) total += weight;
  return Math.max(FAMILIAR_CAP, total);
}

function formalScore(tokens: readonly string[], padded: string): number {
  const hits = new Set<string>();
  for (const token of tokens) for (const key of lexiconKeys(token, FORMAL_WORDS)) hits.add(key);
  for (const phrase of phraseHits(padded, FORMAL_PHRASES)) hits.add(`expr:${phrase}`);
  return Math.min(FORMAL_CAP, hits.size * FORMAL_WEIGHT);
}

function hasEmoji(text: string): boolean {
  return EMOJI_PATTERN.test(text) || EMOTICON_PATTERN.test(text);
}

function punctuationScore(text: string): number {
  const exclamations = text.split("!").length - 1;
  let score = Math.max(EXCLAMATION_CAP, exclamations * EXCLAMATION);
  if (DOUBLE_PUNCTUATION_PATTERN.test(text)) score += EXPRESSIVE_PUNCTUATION;
  return score;
}

function lengthScore(words: number): number {
  if (words <= LENGTH_SHORT_MAX) return LENGTH_SHORT;
  if (words >= LENGTH_VERY_LONG_MIN) return LENGTH_VERY_LONG;
  if (words >= LENGTH_LONG_MIN) return LENGTH_LONG;
  return 0;
}

function wordSizeScore(tokens: readonly string[]): number {
  if (tokens.length === 0) return 0;
  let letters = 0;
  for (const token of tokens) letters += token.replace(/['-]/g, "").length;
  const average = letters / tokens.length;
  if (average > LONG_WORDS_MIN_AVERAGE) return LONG_WORDS;
  if (average < SHORT_WORDS_MAX_AVERAGE) return SHORT_WORDS;
  return 0;
}

/** Ton d'une phrase : valeur continue, niveau et nombre de mots. */
export function analyzeSentenceTone(text: string): SentenceTone {
  const originalWords = text.match(WORD_PATTERN) ?? [];
  const words = originalWords.length;
  const tokens = normalizeText(text).match(WORD_PATTERN) ?? [];
  const padded = ` ${tokens.join(" ")} `;

  let raw = BASE_RAW;
  if (words < MIN_WORDS) {
    // Phrase très courte : seuls les marqueurs forts comptent.
    if (hasEmoji(text)) raw += EMOJI;
    else if (tokens.some((token) => lexiconKeys(token, STRONG_SLANG_WORDS).length > 0)) raw += SLANG_WEIGHT;
  } else {
    if (usesTutoiement(tokens)) raw += TUTOIEMENT;
    if (usesVouvoiement(tokens)) raw += VOUVOIEMENT;
    raw += familiarScore(tokens, padded);
    raw += formalScore(tokens, padded);
    if (hasNegationWithoutNe(tokens)) raw += NEGATION_NO_NE;
    raw += punctuationScore(text);
    if (hasEmoji(text)) raw += EMOJI;
    if (hasShouting(originalWords)) raw += SHOUTING;
    raw += lengthScore(words);
    const subordinates = countSubordinates(tokens, text.toLowerCase().replace(/’/g, "'"));
    if (subordinates >= 3) raw += SUBORDINATES_MANY;
    else if (subordinates === 2) raw += SUBORDINATES_TWO;
    raw += wordSizeScore(tokens);
  }

  raw = clampRaw(raw);
  return { raw, level: toneFromRaw(raw), words };
}

export interface ToneAggregate {
  score: ToneScore;
  /** Indices (dans le tableau d'entrée) des phrases éloignées, dans l'ordre de `score.farSentences`. */
  farIndexes: number[];
}

/** Agrège le ton des phrases et repère les plus éloignées du ton visé. */
export function scoreTone(
  sentences: readonly { text: string; tone: SentenceTone }[],
  targetLevel: ToneLevel,
): ToneAggregate {
  let weighted = 0;
  let totalWords = 0;
  const far: { index: number; distance: number; gap: number }[] = [];

  sentences.forEach((sentence, index) => {
    const { raw, level, words } = sentence.tone;
    weighted += raw * words;
    totalWords += words;
    if (words < MIN_WORDS) return;
    const distance = Math.abs(level - targetLevel);
    if (distance >= 1) far.push({ index, distance, gap: Math.abs(raw - targetLevel) });
  });

  far.sort((a, b) => b.distance - a.distance || b.gap - a.gap || a.index - b.index);
  const kept = far.slice(0, FAR_SENTENCES_MAX);
  const level = toneFromRaw(totalWords > 0 ? weighted / totalWords : BASE_RAW);
  const farSentences: ToneSentence[] = kept.map(({ index, distance }) => ({
    text: sentences[index].text,
    level: sentences[index].tone.level,
    distance,
  }));
  return {
    score: { level, label: toneLabel(level), targetLevel, farSentences },
    farIndexes: kept.map((k) => k.index),
  };
}
