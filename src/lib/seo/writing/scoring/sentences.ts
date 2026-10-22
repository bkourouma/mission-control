/**
 * Découpage d'un texte français en phrases (un bloc, éventuellement avec des « \n » issus d'un `<br>`).
 *
 * Règles :
 * - Un « \n » est toujours une frontière.
 * - Fin de phrase : `.` `!` `?` `…` (et suites) suivis d'une espace (U+00A0 comprise) ou de la fin du texte. Les
 *   fermants collés au terminateur (» ” " ’ ) ]), y compris après une espace avant « » », restent dans la phrase.
 * - Il n'y a frontière que si le premier caractère significatif suivant est une majuscule, un chiffre, un guillemet
 *   ou une parenthèse ouvrants, un tiret de dialogue, ou la fin du texte. Une suite de points de suspension seule
 *   n'est pas significative.
 * - Jamais de frontière après un point qui suit une abréviation courante, un sigle à points (U.S.A.), une initiale
 *   seule (J. Dupont) ou un nombre ordinal en tête de phrase (1. Titre). « etc. » suivi d'une majuscule coupe.
 * - Les nombres, dates, adresses web et courriels (point collé aux caractères voisins) ne coupent jamais.
 * - Les deux-points et le point-virgule ne sont pas des frontières.
 *
 * Un span sans lettre ni chiffre est écarté. Complexité linéaire.
 */
import { normalizeWord } from "./normalize";
import type { TextSpan } from "./model";

/** Abréviations (normalisées : minuscules, sans accent) après lesquelles un point ne termine jamais la phrase. */
const ABBREVIATIONS = new Set([
  "m",
  "mme",
  "mlle",
  "mm",
  "mmes",
  "dr",
  "pr",
  "me",
  "mgr",
  "st",
  "ste",
  "cie",
  "cdt",
  "gal",
  "col",
  "lt",
  "sr",
  "jr",
  "av",
  "apr",
  "j.-c",
  "cf",
  "env",
  "min",
  "max",
  "tel",
  "fig",
  "p",
  "pp",
  "vol",
  "ed",
  "ex",
  "p.ex",
  "n°",
  "no",
  "art",
  "chap",
  "sect",
  "ref",
  "suiv",
  "sarl",
  "s.a.r.l",
]);

const ACRONYM_WITH_DOTS = /^\p{L}(?:\.\p{L})+$/u;
const SINGLE_UPPERCASE = /^\p{Lu}$/u;
const ONLY_DIGITS = /^\d+$/;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

/** Caractères qui ferment une phrase quand ils suivent immédiatement le terminateur. */
const CLOSERS = new Set(["»", "”", '"', "’", ")", "]"]);
/** Ouvrants de guillemet ou de parenthèse et tirets de dialogue qui autorisent une frontière. */
const OPENERS = new Set(["«", "“", '"', "(", "[", "‘", "¿", "—", "–"]);
/** Séparateurs qui délimitent le mot précédant un point. */
const WORD_SEPARATORS = new Set(["(", "[", "«", "“", '"', "‘", "'", "’", "—", "–"]);
const TERMINATORS = new Set([".", "!", "?", "…"]);

function isSpace(char: string): boolean {
  return char === " " || char === "\t" || char === "\r" || char === " " || char === " " || char === " ";
}

function isUpperOrDigit(char: string): boolean {
  if (char >= "0" && char <= "9") return true;
  return char !== char.toLowerCase();
}

/** Mémoire de la dernière recherche de `nextSignificant` : évite de reparcourir une longue suite de terminateurs. */
interface SignificantMemo {
  from: number;
  result: number;
}

/**
 * Premier caractère significatif après `from` (espaces et suites de terminateurs seuls ignorés) ; `to` si aucun.
 * Le parcours depuis une position `from` donne le même résultat que depuis toute position `from2` comprise entre
 * `from` et ce résultat : le dernier résultat est donc mémorisé, ce qui rend le découpage linéaire même sur
 * « . . . . . » répété des milliers de fois.
 */
function nextSignificant(text: string, from: number, to: number, memo: SignificantMemo): number {
  if (from >= memo.from && from <= memo.result) return memo.result;
  let i = from;
  let result = to;
  for (;;) {
    while (i < to && isSpace(text[i])) i++;
    if (i >= to || !TERMINATORS.has(text[i])) {
      result = i;
      break;
    }
    let j = i;
    while (j < to && TERMINATORS.has(text[j])) j++;
    if (j < to && !isSpace(text[j])) {
      result = i; // « ?Oui » : ce n'est pas une suite seule
      break;
    }
    i = j;
  }
  memo.from = from;
  memo.result = result;
  return result;
}

/** Vrai si le point en `dot` suit une abréviation, un sigle, une initiale ou un ordinal de tête. */
function followsNonBreaking(text: string, sentenceStart: number, dot: number): boolean {
  let from = dot;
  while (from > sentenceStart && !isSpace(text[from - 1]) && !WORD_SEPARATORS.has(text[from - 1])) from--;
  if (from === dot) return false;
  const token = text.slice(from, dot);
  if (ABBREVIATIONS.has(normalizeWord(token))) return true;
  if (ACRONYM_WITH_DOTS.test(token) || SINGLE_UPPERCASE.test(token)) return true;
  return from === sentenceStart && ONLY_DIGITS.test(token);
}

/** Fin (exclue) de la phrase si le terminateur en `i` la ferme (sinon -1), et position où reprendre le balayage. */
function sentenceEndAt(
  text: string,
  sentenceStart: number,
  i: number,
  to: number,
  memo: SignificantMemo,
): { end: number; next: number } {
  let j = i;
  while (j < to && TERMINATORS.has(text[j])) j++;
  let k = j;
  for (;;) {
    if (k < to && CLOSERS.has(text[k])) {
      k++;
      continue;
    }
    let m = k;
    while (m < to && isSpace(text[m])) m++;
    if (m > k && m < to && text[m] === "»") {
      k = m + 1;
      continue;
    }
    break;
  }
  if (k < to && !isSpace(text[k])) return { end: -1, next: k };
  const significant = nextSignificant(text, k, to, memo);
  if (significant < to) {
    const char = text[significant];
    if (!isUpperOrDigit(char) && !OPENERS.has(char)) return { end: -1, next: k };
    if (k === j && j - i === 1 && text[i] === "." && followsNonBreaking(text, sentenceStart, i)) {
      return { end: -1, next: k };
    }
  }
  return { end: k, next: k };
}

function pushSpan(text: string, start: number, end: number, out: TextSpan[]): void {
  let e = end;
  while (e > start && (isSpace(text[e - 1]) || text[e - 1] === "\n")) e--;
  if (e <= start) return;
  if (!LETTER_OR_DIGIT.test(text.slice(start, e))) return;
  out.push({ start, end: e });
}

function splitLine(text: string, from: number, to: number, out: TextSpan[]): void {
  const memo: SignificantMemo = { from: -1, result: -1 };
  let start = from;
  while (start < to && isSpace(text[start])) start++;
  let i = start;
  while (i < to) {
    if (!TERMINATORS.has(text[i])) {
      i++;
      continue;
    }
    const { end, next } = sentenceEndAt(text, start, i, to, memo);
    if (end === -1) {
      i = next;
      continue;
    }
    pushSpan(text, start, end, out);
    start = end;
    while (start < to && isSpace(text[start])) start++;
    i = start;
  }
  if (start < to) pushSpan(text, start, to, out);
}

/** Découpe `text` en phrases rognées, non vides, dans l'ordre et sans chevauchement. */
export function splitSentences(text: string): TextSpan[] {
  const spans: TextSpan[] = [];
  let lineStart = 0;
  while (lineStart <= text.length) {
    const newline = text.indexOf("\n", lineStart);
    const lineEnd = newline === -1 ? text.length : newline;
    splitLine(text, lineStart, lineEnd, spans);
    lineStart = lineEnd + 1;
  }
  return spans;
}
