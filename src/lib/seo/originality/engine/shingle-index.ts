/**
 * Index des « shingles » (suites de SHINGLE_SIZE mots consécutifs) de plusieurs séquences d'entiers.
 *
 * Clé : empreinte 32 bits des SHINGLE_SIZE entiers ; les collisions sont écartées en comparant les entiers à chaque
 * accès. Tout est en tableaux typés (aucune chaîne par shingle). Un shingle contenant un identifiant négatif (mot cité
 * côté texte) n'est jamais indexé.
 *
 * PLAFOND : au plus MAX_OCCURRENCES occurrences conservées par shingle distinct (dans l'ordre séquence puis position),
 * pour borner le temps sur les textes répétitifs. Les occurrences au-delà sont ignorées.
 */

import { SHINGLE_SIZE } from "../types";

export const MAX_OCCURRENCES = 32;

export function shingleHash(ids: Int32Array, pos: number): number {
  let h = 0x811c9dc5 | 0;
  for (let k = 0; k < SHINGLE_SIZE; k++) {
    h = Math.imul(h ^ (ids[pos + k] + 1), 0x9e3779b1);
    h = (h << 13) | (h >>> 19);
  }
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  return h | 0;
}

export class ShingleIndex {
  private readonly seqs: Int32Array[];
  private readonly mask: number;
  private readonly slotHead: Int32Array;
  private readonly entHash: Int32Array;
  private readonly entSeq: Int32Array;
  private readonly entPos: Int32Array;
  private readonly entNext: Int32Array;
  private readonly entCount: Int32Array;
  private readonly entOccHead: Int32Array;
  private readonly entOccTail: Int32Array;
  private readonly occSeq: Int32Array;
  private readonly occPos: Int32Array;
  private readonly occNext: Int32Array;
  private entries = 0;
  private occurrences = 0;

  constructor(seqs: Int32Array[]) {
    this.seqs = seqs;
    let total = 0;
    for (const s of seqs) total += Math.max(0, s.length - SHINGLE_SIZE + 1);
    let size = 16;
    while (size < total * 2) size <<= 1;
    this.mask = size - 1;
    this.slotHead = new Int32Array(size).fill(-1);
    this.entHash = new Int32Array(total);
    this.entSeq = new Int32Array(total);
    this.entPos = new Int32Array(total);
    this.entNext = new Int32Array(total);
    this.entCount = new Int32Array(total);
    this.entOccHead = new Int32Array(total);
    this.entOccTail = new Int32Array(total);
    this.occSeq = new Int32Array(total);
    this.occPos = new Int32Array(total);
    this.occNext = new Int32Array(total);
    for (let q = 0; q < seqs.length; q++) this.addSequence(q);
  }

  private same(entry: number, ids: Int32Array, pos: number): boolean {
    const rep = this.seqs[this.entSeq[entry]];
    const rp = this.entPos[entry];
    for (let k = 0; k < SHINGLE_SIZE; k++) if (rep[rp + k] !== ids[pos + k]) return false;
    return true;
  }

  private addSequence(q: number): void {
    const ids = this.seqs[q];
    let valid = 0;
    for (let i = 0; i < ids.length; i++) {
      if (ids[i] < 0) valid = 0;
      else valid++;
      if (valid < SHINGLE_SIZE) continue;
      const p = i - SHINGLE_SIZE + 1;
      const h = shingleHash(ids, p);
      const slot = h & this.mask;
      let e = this.slotHead[slot];
      while (e >= 0 && !(this.entHash[e] === h && this.same(e, ids, p))) e = this.entNext[e];
      if (e < 0) {
        e = this.entries++;
        this.entHash[e] = h;
        this.entSeq[e] = q;
        this.entPos[e] = p;
        this.entNext[e] = this.slotHead[slot];
        this.slotHead[slot] = e;
        this.entCount[e] = 0;
        this.entOccHead[e] = -1;
        this.entOccTail[e] = -1;
      }
      if (this.entCount[e] >= MAX_OCCURRENCES) continue;
      const o = this.occurrences++;
      this.occSeq[o] = q;
      this.occPos[o] = p;
      this.occNext[o] = -1;
      if (this.entOccTail[e] < 0) this.entOccHead[e] = o;
      else this.occNext[this.entOccTail[e]] = o;
      this.entOccTail[e] = o;
      this.entCount[e]++;
    }
  }

  /** Entrée du shingle de `ids` à `pos` (doit être valide), ou -1 s'il n'est pas indexé. */
  lookup(ids: Int32Array, pos: number): number {
    const h = shingleHash(ids, pos);
    let e = this.slotHead[h & this.mask];
    while (e >= 0 && !(this.entHash[e] === h && this.same(e, ids, pos))) e = this.entNext[e];
    return e;
  }

  /** Première occurrence d'une entrée (−1 si aucune), puis `nextOccurrence`. */
  firstOccurrence(entry: number): number {
    return this.entOccHead[entry];
  }
  nextOccurrence(occ: number): number {
    return this.occNext[occ];
  }
  occurrenceSeq(occ: number): number {
    return this.occSeq[occ];
  }
  occurrencePos(occ: number): number {
    return this.occPos[occ];
  }
}
