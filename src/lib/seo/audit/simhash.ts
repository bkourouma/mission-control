/**
 * Empreinte simhash 64 bits d'un texte (détection des quasi-doublons) et distance de Hamming entre deux empreintes.
 *
 * Caractéristiques : triplets de mots consécutifs (« shingles ») du texte en minuscules ; un texte de moins de trois mots
 * utilise ses mots seuls. Chaque caractéristique est hachée en 64 bits (deux FNV-1a 32 bits de graines différentes, calculés
 * avec Math.imul : pas de BigInt, rapide sur des milliers de pages). Format stocké : 16 caractères hexadécimaux minuscules,
 * zéros à gauche conservés. Fonctions pures, sans dépendance.
 */

const WORD_RE = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;
const SIMHASH_RE = /^[0-9a-f]{16}$/;

/** FNV-1a 32 bits d'une chaîne (UTF-16), à partir de la graine donnée. */
function fnv1a32(text: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  // Mélange final (avalanche) pour mieux répartir les bits des chaînes courtes.
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

/** Mots du texte, en minuscules. */
export function simhashWords(text: string): string[] {
  const out: string[] = [];
  const lower = String(text ?? "").toLowerCase();
  WORD_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = WORD_RE.exec(lower)) !== null) out.push(m[0]);
  return out;
}

const hex8 = (n: number) => (n >>> 0).toString(16).padStart(8, "0");

/** Empreinte simhash 64 bits (16 caractères hexadécimaux minuscules) ; null si le texte ne contient aucun mot. */
export function computeSimhash(text: string): string | null {
  const words = simhashWords(text);
  if (words.length === 0) return null;
  const weights = new Int32Array(64);
  const add = (feature: string) => {
    const hi = fnv1a32(feature, 0x811c9dc5);
    const lo = fnv1a32(feature, 0x01234567);
    for (let b = 0; b < 32; b++) {
      weights[b] += (hi >>> (31 - b)) & 1 ? 1 : -1;
      weights[32 + b] += (lo >>> (31 - b)) & 1 ? 1 : -1;
    }
  };
  if (words.length < 3) for (const w of words) add(w);
  else for (let i = 0; i + 2 < words.length; i++) add(`${words[i]} ${words[i + 1]} ${words[i + 2]}`);
  let hi = 0;
  let lo = 0;
  for (let b = 0; b < 32; b++) {
    if (weights[b] > 0) hi |= 1 << (31 - b);
    if (weights[32 + b] > 0) lo |= 1 << (31 - b);
  }
  return hex8(hi) + hex8(lo);
}

/** Vrai si la valeur a le format stocké (16 caractères hexadécimaux minuscules). */
export function isSimhash(value: unknown): value is string {
  return typeof value === "string" && SIMHASH_RE.test(value);
}

function popcount32(n: number): number {
  let v = n >>> 0;
  v = v - ((v >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24) & 0xff;
}

/** Distance de Hamming entre deux empreintes (0 à 64) ; null si l'une des deux n'a pas le format attendu. */
export function hammingDistance(a: string, b: string): number | null {
  if (!isSimhash(a) || !isSimhash(b)) return null;
  const x = parseInt(a.slice(0, 8), 16) ^ parseInt(b.slice(0, 8), 16);
  const y = parseInt(a.slice(8), 16) ^ parseInt(b.slice(8), 16);
  return popcount32(x) + popcount32(y);
}

/** Les quatre blocs de 16 bits d'une empreinte (4 caractères hexadécimaux chacun), pour le regroupement par blocs. */
export function simhashBands(hash: string): [string, string, string, string] {
  return [hash.slice(0, 4), hash.slice(4, 8), hash.slice(8, 12), hash.slice(12, 16)];
}
