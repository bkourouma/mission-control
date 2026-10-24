/**
 * Répétitions internes : suites d'au moins MIN_COPIED_RUN_WORDS mots (non cités) qui apparaissent plusieurs fois
 * dans le texte lui-même.
 *
 * Méthode : appariement du texte avec lui-même (diagonales j → i, j < i) via l'index des shingles ; chaque tronçon
 * maximal ≥ 8 mots est rattaché à un groupe de même contenu (empreintes doubles de préfixes). Un groupe est retenu s'il
 * compte au moins 2 occurrences non chevauchantes (y compris les copies collées sans rien entre elles : « P P P » =
 * 3 occurrences de P, grâce à la plus petite période de la zone périodique, et les occurrences retrouvées par l'index
 * du premier shingle du motif) ; il est écarté si TOUTES ses occurrences connues sont contenues
 * dans des occurrences d'une répétition strictement plus longue (« sous-suite d'une répétition plus longue »).
 *
 * Limite : l'index ne conserve que les 32 premières occurrences de chaque shingle (MAX_OCCURRENCES) ; le compte
 * d'occurrences devient approximatif dès qu'un même bloc est copié environ 65 fois de suite ou plus (texte dégénéré,
 * même mot répété des milliers de fois). Le temps reste borné et la note n'est jamais affectée (répétitions
 * informatives seulement).
 */

import { MIN_COPIED_RUN_WORDS, SHINGLE_SIZE, type RepeatedPassage } from "../types";
import { ShingleIndex } from "./shingle-index";

const BASE_1 = 0x01000193 | 0;
const BASE_2 = 0x2545f491 | 0;

interface Group {
  length: number;
  h1: number;
  h2: number;
  positions: number[];
}

export function findRepeats(ids: Int32Array, starts: Int32Array, ends: Int32Array): RepeatedPassage[] {
  const n = ids.length;
  if (n < MIN_COPIED_RUN_WORDS) return [];

  const ph1 = new Int32Array(n + 1);
  const ph2 = new Int32Array(n + 1);
  const pow1 = new Int32Array(n + 1);
  const pow2 = new Int32Array(n + 1);
  pow1[0] = 1;
  pow2[0] = 1;
  for (let k = 0; k < n; k++) {
    ph1[k + 1] = (Math.imul(ph1[k], BASE_1) + ids[k] + 2) | 0;
    ph2[k + 1] = (Math.imul(ph2[k], BASE_2) + ids[k] + 7) | 0;
    pow1[k + 1] = Math.imul(pow1[k], BASE_1);
    pow2[k + 1] = Math.imul(pow2[k], BASE_2);
  }

  const groups: Group[] = [];
  const byKey = new Map<number, number[]>();
  const windowHash1 = (p: number, length: number): number => (ph1[p + length] - Math.imul(ph1[p], pow1[length])) | 0;
  const windowHash2 = (p: number, length: number): number => (ph2[p + length] - Math.imul(ph2[p], pow2[length])) | 0;
  const sameWindow = (a: number, b: number, length: number): boolean =>
    windowHash1(a, length) === windowHash1(b, length) && windowHash2(a, length) === windowHash2(b, length);

  /** Ajoute des positions de début au groupe (longueur, contenu) de la fenêtre `[first, first + length)`. */
  const addToGroup = (first: number, length: number, starts: number[]): void => {
    const h1 = windowHash1(first, length);
    const h2 = windowHash2(first, length);
    let list = byKey.get(h1);
    if (list === undefined) {
      list = [];
      byKey.set(h1, list);
    }
    let group: Group | undefined;
    for (const g of list) {
      if (groups[g].length === length && groups[g].h2 === h2) {
        group = groups[g];
        break;
      }
    }
    if (group === undefined) {
      group = { length, h1, h2, positions: [] };
      groups.push(group);
      list.push(groups.length - 1);
    }
    for (const x of starts) group.positions.push(x);
  };

  /** Diviseurs de `d` par ordre croissant. */
  const divisors = (d: number): number[] => {
    const small: number[] = [];
    const large: number[] = [];
    for (let e = 1; e * e <= d; e++) {
      if (d % e !== 0) continue;
      small.push(e);
      if (e * e !== d) large.push(d / e);
    }
    return small.concat(large.reverse());
  };

  /**
   * Tronçon maximal de `length` mots présent en `p` et en `p + d`. Si les deux copies ne se chevauchent pas
   * (`length <= d`), c'est une suite répétée de `length` mots. Sinon la zone `[p, p + length + d)` est périodique :
   * le motif est ramené à sa plus petite période (diviseur de `d`), prolongé à MIN_COPIED_RUN_WORDS mots au moins,
   * et toutes ses occurrences consécutives sont enregistrées (« P P P » donne 3 occurrences de P).
   */
  const addRun = (p: number, d: number, length: number): void => {
    if (length < MIN_COPIED_RUN_WORDS) return;
    // Plus petite période `e` (diviseur de `size`) du bloc `[p, p + size)`.
    const primitivePeriod = (size: number): number => {
      for (const e of divisors(size)) if (e === size || sameWindow(p, p + e, size - e)) return e;
      return size;
    };
    const extend = (period: number): number =>
      period >= MIN_COPIED_RUN_WORDS ? period : period * Math.ceil(MIN_COPIED_RUN_WORDS / period);
    const starts: number[] = [];
    if (length <= d) {
      // Deux copies distinctes du bloc ; un bloc lui-même périodique (« P P ») est ramené à son motif P.
      const unit = extend(primitivePeriod(length));
      for (const copy of [p, p + d]) for (let x = copy; x + unit <= copy + length; x += unit) starts.push(x);
      addToGroup(p, unit, starts);
      return;
    }
    const unit = extend(primitivePeriod(d));
    const end = p + length + d;
    for (let x = p; x + unit <= end; x += unit) starts.push(x);
    if (starts.length >= 2) addToGroup(p, unit, starts);
  };

  const index = new ShingleIndex([ids]);
  const last = new Int32Array(n + 1).fill(-2);
  const begin = new Int32Array(n + 1).fill(-2);
  let valid = 0;
  for (let i = 0; i < n; i++) {
    if (ids[i] < 0) valid = 0;
    else valid++;
    if (valid < SHINGLE_SIZE) continue;
    const p = i - SHINGLE_SIZE + 1;
    const entry = index.lookup(ids, p);
    if (entry < 0) continue;
    for (let o = index.firstOccurrence(entry); o >= 0; o = index.nextOccurrence(o)) {
      const j = index.occurrencePos(o);
      if (j >= p) break; // occurrences triées par position : seules les plus anciennes comptent
      const d = p - j;
      if (last[d] === p - 1) {
        last[d] = p;
      } else {
        if (begin[d] !== -2) addRun(begin[d] - d, d, last[d] - begin[d] + SHINGLE_SIZE);
        begin[d] = p;
        last[d] = p;
      }
    }
  }
  for (let d = 0; d <= n; d++) {
    if (begin[d] !== -2) addRun(begin[d] - d, d, last[d] - begin[d] + SHINGLE_SIZE);
  }

  // Occurrences distinctes, non chevauchantes ; groupes retenus.
  interface Candidate {
    length: number;
    positions: number[];
    occurrences: number;
  }
  const candidates: Candidate[] = [];
  for (const g of groups) {
    // Occurrences retrouvées par l'index (premier shingle du motif, contenu vérifié par empreinte) : complètent
    // celles issues des tronçons (ex. « P n P n P » : P en 0, 61 et 122).
    const found = Int32Array.from(g.positions).sort();
    const entry = index.lookup(ids, found[0]);
    const extra: number[] = [];
    if (entry >= 0) {
      for (let o = index.firstOccurrence(entry); o >= 0; o = index.nextOccurrence(o)) {
        const x = index.occurrencePos(o);
        if (x + g.length <= n && sameWindow(found[0], x, g.length)) extra.push(x);
      }
    }
    const sorted = extra.length > 0 ? Int32Array.from([...found, ...extra]).sort() : found;
    const positions: number[] = [];
    for (let k = 0; k < sorted.length; k++) if (k === 0 || sorted[k] !== sorted[k - 1]) positions.push(sorted[k]);
    let occurrences = 1;
    let lastStart = positions[0];
    for (let k = 1; k < positions.length; k++) {
      if (positions[k] >= lastStart + g.length) {
        occurrences++;
        lastStart = positions[k];
      }
    }
    if (occurrences >= 2) candidates.push({ length: g.length, positions, occurrences });
  }
  candidates.sort((a, b) => b.length - a.length || a.positions[0] - b.positions[0]);

  // Fenwick « maximum de préfixe » : pour un début x, plus grande fin d'une occurrence plus longue commençant ≤ x.
  const tree = new Int32Array(n + 2);
  const update = (start: number, end: number): void => {
    for (let k = start + 1; k <= n; k += k & -k) if (tree[k] < end) tree[k] = end;
  };
  const query = (x: number): number => {
    let best = 0;
    for (let k = x + 1; k > 0; k -= k & -k) if (tree[k] > best) best = tree[k];
    return best;
  };

  const repeats: RepeatedPassage[] = [];
  for (let from = 0; from < candidates.length; ) {
    let to = from;
    while (to < candidates.length && candidates[to].length === candidates[from].length) to++;
    for (let c = from; c < to; c++) {
      const cand = candidates[c];
      let allInside = true;
      for (const x of cand.positions) {
        if (query(x) < x + cand.length) {
          allInside = false;
          break;
        }
      }
      if (allInside) continue;
      const first = cand.positions[0];
      repeats.push({
        start: starts[first],
        end: ends[first + cand.length - 1],
        wordCount: cand.length,
        occurrences: cand.occurrences,
      });
    }
    for (let c = from; c < to; c++) {
      for (const x of candidates[c].positions) update(x, x + candidates[c].length);
    }
    from = to;
  }
  repeats.sort((a, b) => a.start - b.start || b.wordCount - a.wordCount);
  return repeats;
}
