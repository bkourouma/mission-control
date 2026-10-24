/**
 * Moteur de calcul de l'originalité d'un texte : pur, déterministe, sans E/S ni horloge, utilisable partout.
 *
 *   import { computeOriginality } from "@/lib/seo/originality/engine";
 *   const report = computeOriginality({ text, sources });   // OriginalityReport (failures toujours vide)
 *
 * FORMULES
 * - Mots : suites de lettres/chiffres (apostrophes internes conservées, tiret = séparateur), comparés après
 *   normalisation (minuscules, sans accents). Les positions sont des décalages UTF-16 exacts du texte d'entrée.
 * - Citations : les mots entre « et » ne peuvent appartenir à aucun passage repris ni à aucune répétition ; ils
 *   comptent dans le nombre de mots du texte.
 * - Correspondances : tronçon exact ≥ 8 mots identiques à une même source, ou fenêtre de 12 mots dont 6 des 7 shingles
 *   (suites de 6 mots) figurent dans une même source (match.ts). Index de shingles plafonné à 32 occurrences par
 *   shingle (les sources lues en dernier peuvent perdre des correspondances sur des suites ultra-répétitives).
 * - Attribution : un mot n'appartient qu'à un passage. Les candidats de toutes les sources, du plus long au plus
 *   court (puis ordre des sources, puis début), ne gardent que leurs mots libres ; un morceau restant de moins de
 *   8 mots est abandonné.
 * - Note = round(100 × (1 − mots repris / mots du texte)), bornée à [0, 100], plafonnée à 99 dès qu'un mot est repris,
 *   100 sans mot ou sans reprise. Niveau : ≥ 85 « good », ≥ 60 « watch », sinon « low » (SCORE_THRESHOLDS).
 * - Répétitions internes (repeats.ts) : informatives, elles ne changent jamais la note.
 */

import {
  EXCERPT_MAX,
  MIN_COPIED_RUN_WORDS,
  SCORE_THRESHOLDS,
  SHINGLE_SIZE,
  type CopiedPassage,
  type OriginalityLevel,
  type OriginalityReport,
  type OriginalitySource,
  type OriginalitySourceKind,
} from "../types";
import { findCandidates, type SeqMatch } from "./match";
import { findRepeats } from "./repeats";
import { scanWords, tokenize, Vocabulary, type ScannedWords } from "./tokenize";

export { tokenize };
export type { Token } from "./tokenize";

export interface EngineSource {
  id: string;
  kind: OriginalitySourceKind;
  label: string;
  url: string | null;
  documentId: string | null;
  position: number | null;
  text: string;
}

export interface EngineInput {
  text: string;
  sources: EngineSource[];
}

interface Candidate {
  source: number; // rang dans le tableau d'entrée
  a: number;
  b: number;
}

/** Extrait borné : coupe sans séparer une paire de substituts et termine par « … » en restant ≤ EXCERPT_MAX. */
function boundExcerpt(slice: string): string {
  if (slice.length <= EXCERPT_MAX) return slice;
  let cut = EXCERPT_MAX - 1;
  const code = slice.charCodeAt(cut - 1);
  if (code >= 0xd800 && code <= 0xdbff) cut--;
  return `${slice.slice(0, cut)}…`;
}

function levelOf(score: number): OriginalityLevel {
  if (score >= SCORE_THRESHOLDS.good) return "good";
  if (score >= SCORE_THRESHOLDS.watch) return "watch";
  return "low";
}

function excerptFor(
  match: SeqMatch,
  words: ScannedWords,
  sourceText: string,
  a: number,
  b: number,
): string {
  // Tronçon exact le plus long qui recoupe [a, b] (égalité : début texte, puis début source le plus petits).
  let bestLen = 0;
  let bestText = 0;
  let bestSrc = 0;
  const runs = match.runs;
  for (let r = 0; r < runs.length; r += 3) {
    const ts = runs[r];
    const len = runs[r + 1];
    if (ts > b || ts + len - 1 < a) continue;
    const src = runs[r + 2];
    if (
      len > bestLen ||
      (len === bestLen && (ts < bestText || (ts === bestText && src < bestSrc)))
    ) {
      bestLen = len;
      bestText = ts;
      bestSrc = src;
    }
  }
  let first = bestSrc;
  let count = bestLen;
  if (bestLen === 0) {
    // Aucun tronçon : autour du premier shingle présent dans le passage.
    count = SHINGLE_SIZE;
    first = 0;
    const present = match.present;
    if (present !== null) {
      for (let k = a; k <= b - SHINGLE_SIZE + 1; k++) {
        if (present[k] >= 0) {
          first = present[k];
          break;
        }
      }
    }
  }
  const last = Math.min(first + count - 1, words.ends.length - 1);
  if (last < first) return sourceText.slice(0, EXCERPT_MAX);
  const slice = sourceText.slice(words.starts[first], words.ends[last]);
  return slice.length > 0 ? boundExcerpt(slice) : sourceText.slice(0, EXCERPT_MAX);
}

export function computeOriginality(input: EngineInput): OriginalityReport {
  const vocab = new Vocabulary();
  const text = scanWords(input.text, vocab, true);
  const wordCount = text.ids.length;

  // Les mots cités ne peuvent faire partie d'aucune correspondance : identifiant négatif.
  const textIds = text.ids.slice();
  for (let k = 0; k < wordCount; k++) if (text.quoted[k] === 1) textIds[k] = -1;

  const scanned: Array<ScannedWords | null> = [];
  let sourcesCompared = 0;
  const indexed: number[] = []; // rangs des sources de plus de SHINGLE_SIZE-1 mots
  const seqs: Int32Array[] = [];
  for (let s = 0; s < input.sources.length; s++) {
    const words = scanWords(input.sources[s].text, vocab, false);
    scanned.push(words);
    if (words.ids.length >= 1) sourcesCompared++;
    if (words.ids.length >= SHINGLE_SIZE) {
      indexed.push(s);
      seqs.push(words.ids);
    }
  }

  const matches = wordCount >= SHINGLE_SIZE ? findCandidates(textIds, seqs) : [];

  const candidates: Candidate[] = [];
  for (let k = 0; k < matches.length; k++) {
    const iv = matches[k].intervals;
    for (let r = 0; r < iv.length; r += 2) candidates.push({ source: indexed[k], a: iv[r], b: iv[r + 1] });
  }
  candidates.sort(
    (x, y) => y.b - y.a - (x.b - x.a) || x.source - y.source || x.a - y.a,
  );

  // Attribution : un mot, un seul passage.
  const assigned = new Uint8Array(wordCount);
  const rankOfSource = new Map<number, number>();
  indexed.forEach((s, k) => rankOfSource.set(s, k));
  const passages: Array<CopiedPassage & { source: number; a: number; b: number }> = [];
  let copied = 0;
  for (const cand of candidates) {
    let w = cand.a;
    while (w <= cand.b) {
      if (assigned[w] === 1) {
        w++;
        continue;
      }
      let e = w;
      while (e + 1 <= cand.b && assigned[e + 1] === 0) e++;
      const length = e - w + 1;
      if (length >= MIN_COPIED_RUN_WORDS) {
        for (let x = w; x <= e; x++) assigned[x] = 1;
        const k = rankOfSource.get(cand.source) as number;
        const src = input.sources[cand.source];
        passages.push({
          start: text.starts[w],
          end: text.ends[e],
          wordCount: length,
          sourceId: src.id,
          excerpt: excerptFor(matches[k], scanned[cand.source] as ScannedWords, src.text, w, e),
          source: cand.source,
          a: w,
          b: e,
        });
        copied += length;
      }
      w = e + 1;
    }
  }
  passages.sort((x, y) => x.start - y.start);

  // Sources ayant au moins un passage, triées par mots repris décroissants puis ordre d'entrée.
  const copiedBySource = new Map<number, number>();
  for (const p of passages) copiedBySource.set(p.source, (copiedBySource.get(p.source) ?? 0) + p.wordCount);
  const sources: OriginalitySource[] = [...copiedBySource.keys()]
    .sort((x, y) => (copiedBySource.get(y) as number) - (copiedBySource.get(x) as number) || x - y)
    .map((s) => {
      const src = input.sources[s];
      return {
        id: src.id,
        kind: src.kind,
        label: src.label,
        url: src.url,
        documentId: src.documentId,
        position: src.position,
        wordCount: (scanned[s] as ScannedWords).ids.length,
      };
    });

  let score = 100;
  if (wordCount > 0 && copied > 0) {
    score = Math.round(100 * (1 - copied / wordCount));
    score = Math.max(0, Math.min(99, score));
  }

  return {
    score,
    level: levelOf(score),
    wordCount,
    copiedWordCount: copied,
    sources,
    sourcesCompared,
    passages: passages.map((p) => ({
      start: p.start,
      end: p.end,
      wordCount: p.wordCount,
      sourceId: p.sourceId,
      excerpt: p.excerpt,
    })),
    repeats: findRepeats(textIds, text.starts, text.ends),
    failures: [],
  };
}
