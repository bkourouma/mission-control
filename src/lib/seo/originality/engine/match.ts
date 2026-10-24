/**
 * Recherche des correspondances entre le texte et chaque source.
 *
 * - « Tronçon exact » : suite maximale de mots identiques sur une même diagonale (décalage texte/source constant),
 *   détectée par la continuité des shingles consécutifs. Retenu si sa longueur ≥ MIN_COPIED_RUN_WORDS.
 * - Règle de recouvrement : toute fenêtre de 12 mots (7 shingles) dont au moins 6 shingles sont présents, à
 *   n'importe quelle position, dans une même source couvre les mots de ces shingles.
 * - Couverture d'une source = union des deux règles ; candidats = intervalles maximaux de mots couverts.
 *
 * Sortie : pour chaque séquence, les intervalles candidats [a, b] (mots, bornes incluses), tous les tronçons exacts
 * (≥ SHINGLE_SIZE mots, pour choisir l'extrait) et la première position source de chaque shingle présent.
 */

import { MIN_COPIED_RUN_WORDS, SHINGLE_SIZE } from "../types";
import { ShingleIndex } from "./shingle-index";

const OVERLAP_SHINGLES = 7;
const OVERLAP_MIN_PRESENT = 6;

export interface SeqMatch {
  /** a0, b0, a1, b1… (indices de mots du texte, bornes incluses, triés). */
  intervals: number[];
  /** Triplets (début texte, longueur en mots, début source) de tous les tronçons exacts. */
  runs: number[];
  /** Position source du premier hit de chaque shingle du texte (−1 si absent) ; null si aucun hit. */
  present: Int32Array | null;
  hits: number;
}

export function findCandidates(textIds: Int32Array, seqs: Int32Array[]): SeqMatch[] {
  const n = textIds.length;
  const result: SeqMatch[] = seqs.map(() => ({ intervals: [], runs: [], present: null, hits: 0 }));
  if (n < SHINGLE_SIZE || seqs.length === 0) return result;
  const index = new ShingleIndex(seqs);
  const shingles = n - SHINGLE_SIZE + 1;
  const lastD: Array<Int32Array | null> = new Array(seqs.length).fill(null);
  const startD: Array<Int32Array | null> = new Array(seqs.length).fill(null);

  let valid = 0;
  for (let i = 0; i < n; i++) {
    if (textIds[i] < 0) valid = 0;
    else valid++;
    if (valid < SHINGLE_SIZE) continue;
    const p = i - SHINGLE_SIZE + 1;
    const entry = index.lookup(textIds, p);
    if (entry < 0) continue;
    for (let o = index.firstOccurrence(entry); o >= 0; o = index.nextOccurrence(o)) {
      const s = index.occurrenceSeq(o);
      const j = index.occurrencePos(o);
      const m = result[s];
      m.hits++;
      let present = m.present;
      let last = lastD[s];
      let starts = startD[s];
      if (present === null || last === null || starts === null) {
        present = m.present = new Int32Array(shingles).fill(-1);
        last = lastD[s] = new Int32Array(seqs[s].length + n + 1).fill(-2);
        starts = startD[s] = new Int32Array(seqs[s].length + n + 1).fill(-2);
      }
      if (present[p] < 0) present[p] = j;
      const d = j - p + n;
      if (last[d] === p - 1) {
        last[d] = p;
      } else {
        if (starts[d] !== -2) m.runs.push(starts[d], last[d] - starts[d] + SHINGLE_SIZE, starts[d] + d - n);
        starts[d] = p;
        last[d] = p;
      }
    }
  }

  for (let s = 0; s < seqs.length; s++) {
    const m = result[s];
    const last = lastD[s];
    const starts = startD[s];
    if (m.present === null || last === null || starts === null) continue;
    for (let d = 0; d < starts.length; d++) {
      if (starts[d] !== -2) m.runs.push(starts[d], last[d] - starts[d] + SHINGLE_SIZE, starts[d] + d - n);
    }
    m.intervals = coverageIntervals(m, n, shingles);
  }
  return result;
}

function coverageIntervals(m: SeqMatch, n: number, shingles: number): number[] {
  const diff = new Int32Array(n + 1);
  const runs = m.runs;
  for (let r = 0; r < runs.length; r += 3) {
    if (runs[r + 1] >= MIN_COPIED_RUN_WORDS) {
      diff[runs[r]]++;
      diff[runs[r] + runs[r + 1]]--;
    }
  }
  const present = m.present as Int32Array;
  if (m.hits >= OVERLAP_MIN_PRESENT && shingles >= OVERLAP_SHINGLES) {
    const qualified = new Uint8Array(shingles);
    let count = 0;
    for (let k = 0; k < shingles; k++) {
      if (present[k] >= 0) count++;
      if (k >= OVERLAP_SHINGLES && present[k - OVERLAP_SHINGLES] >= 0) count--;
      if (k >= OVERLAP_SHINGLES - 1 && count >= OVERLAP_MIN_PRESENT) {
        for (let w = k - OVERLAP_SHINGLES + 1; w <= k; w++) if (present[w] >= 0) qualified[w] = 1;
      }
    }
    for (let k = 0; k < shingles; k++) {
      if (qualified[k]) {
        diff[k]++;
        diff[k + SHINGLE_SIZE]--;
      }
    }
  }
  const intervals: number[] = [];
  let sum = 0;
  let open = -1;
  for (let w = 0; w < n; w++) {
    sum += diff[w];
    if (sum > 0) {
      if (open < 0) open = w;
    } else if (open >= 0) {
      intervals.push(open, w - 1);
      open = -1;
    }
  }
  if (open >= 0) intervals.push(open, n - 1);
  return intervals;
}
