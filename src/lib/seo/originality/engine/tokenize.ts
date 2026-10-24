/**
 * Découpage en mots du moteur d'originalité. Fonctions pures, sans dépendance serveur.
 *
 * MOT : suite de lettres/chiffres Unicode (marques combinantes incluses) avec apostrophes internes (' ’ ʼ) ;
 * le tiret est un séparateur. Chaque mot est normalisé (`normalizeWord` : minuscules, sans accents, apostrophe
 * droite) SANS toucher au texte lui-même : les positions `start`/`end` (end exclu) sont des décalages UTF-16 exacts du
 * texte d'entrée.
 *
 * CITATION : un mot situé entre « et » (imbrications possibles) est « cité ». Un « sans » correspondant ou un » sans
 * « correspondant est ignoré (rien n'est exclu) : seules les paires fermées délimitent une citation.
 */

import { normalizeWord } from "@/lib/seo/writing/scoring/normalize";

export interface Token {
  norm: string;
  start: number;
  end: number;
  quoted: boolean;
}

/** Vocabulaire partagé : chaque mot normalisé reçoit un entier ≥ 0 (comparaisons d'entiers dans la boucle chaude). */
export class Vocabulary {
  private readonly byRaw = new Map<string, number>();
  private readonly byNorm = new Map<string, number>();
  readonly norms: string[] = [];

  id(raw: string): number {
    const known = this.byRaw.get(raw);
    if (known !== undefined) return known;
    const norm = normalizeWord(raw);
    let id = this.byNorm.get(norm);
    if (id === undefined) {
      id = this.norms.length;
      this.norms.push(norm);
      this.byNorm.set(norm, id);
    }
    this.byRaw.set(raw, id);
    return id;
  }
}

/** Mots d'un texte en tableaux typés (`count` mots ; les tableaux ont exactement cette longueur). */
export interface ScannedWords {
  ids: Int32Array;
  starts: Int32Array;
  ends: Int32Array;
  quoted: Uint8Array;
}

const WORD_PATTERN = /[\p{L}\p{N}\p{M}]+(?:['’ʼ][\p{L}\p{N}\p{M}]+)*/gu;

/** Intervalles [ouverture, fermeture, …] (positions des guillemets) des paires « … » fermées, triés et fusionnés. */
function quoteIntervals(text: string): number[] {
  if (text.indexOf("«") < 0 || text.indexOf("»") < 0) return [];
  const stack: number[] = [];
  const pairs: Array<[number, number]> = [];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0xab) stack.push(i);
    else if (c === 0xbb && stack.length > 0) pairs.push([stack.pop() as number, i]);
  }
  if (pairs.length === 0) return [];
  pairs.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: number[] = [];
  let open = pairs[0][0];
  let close = pairs[0][1];
  for (let k = 1; k < pairs.length; k++) {
    if (pairs[k][0] < close) {
      if (pairs[k][1] > close) close = pairs[k][1];
    } else {
      merged.push(open, close);
      open = pairs[k][0];
      close = pairs[k][1];
    }
  }
  merged.push(open, close);
  return merged;
}

/** Découpe `text` en mots (entiers du vocabulaire, positions, indicateur « cité » si `detectQuotes`). */
export function scanWords(text: string, vocab: Vocabulary, detectQuotes: boolean): ScannedWords {
  const capacity = (text.length >> 1) + 2;
  let ids = new Int32Array(capacity);
  let starts = new Int32Array(capacity);
  let ends = new Int32Array(capacity);
  let quoted = new Uint8Array(capacity);
  const intervals = detectQuotes ? quoteIntervals(text) : [];
  let qi = 0;
  let count = 0;
  WORD_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = WORD_PATTERN.exec(text)) !== null) {
    const start = match.index;
    const raw = match[0];
    ids[count] = vocab.id(raw);
    starts[count] = start;
    ends[count] = start + raw.length;
    if (intervals.length > 0) {
      while (qi < intervals.length && intervals[qi + 1] < start) qi += 2;
      if (qi < intervals.length && intervals[qi] < start) quoted[count] = 1;
    }
    count++;
  }
  ids = ids.slice(0, count);
  starts = starts.slice(0, count);
  ends = ends.slice(0, count);
  quoted = quoted.slice(0, count);
  return { ids, starts, ends, quoted };
}

/** Mots du texte avec forme normalisée, positions UTF-16 exactes (fin exclue) et indicateur « cité ». */
export function tokenize(text: string): Token[] {
  const vocab = new Vocabulary();
  const scanned = scanWords(text, vocab, true);
  const tokens: Token[] = new Array(scanned.ids.length);
  for (let k = 0; k < tokens.length; k++) {
    tokens[k] = {
      norm: vocab.norms[scanned.ids[k]],
      start: scanned.starts[k],
      end: scanned.ends[k],
      quoted: scanned.quoted[k] === 1,
    };
  }
  return tokens;
}
