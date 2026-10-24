/**
 * Outils communs aux tests du moteur d'originalité (aucun test ici) : générateur pseudo-aléatoire à graine fixe,
 * vocabulaire large (un texte « indépendant » ne partage aucune suite de 6 mots avec un autre) et fabriques de sources.
 */
import type { EngineSource } from "./index";

/** Générateur mulberry32 : mêmes graines, mêmes suites, sur toutes les machines. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CONSONNES = ["b", "d", "f", "g", "k", "l", "m", "n", "p", "r", "s", "t", "v"];
const VOYELLES = ["a", "e", "i", "o", "u"];
const SYLLABES = CONSONNES.flatMap((c) => VOYELLES.map((v) => c + v)); // 65 syllabes

/** `n` mots pseudo-aléatoires de 3 ou 4 syllabes (≈ 274 000 mots possibles), lettres ASCII minuscules. */
export function makeWords(seed: number, n: number): string[] {
  const next = rng(seed);
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const nbSyllabes = 3 + Math.floor(next() * 2);
    let mot = "";
    for (let s = 0; s < nbSyllabes; s++) mot += SYLLABES[Math.floor(next() * SYLLABES.length)];
    out.push(mot);
  }
  return out;
}

/** Séparateurs variés d'un texte aplati depuis du HTML (retours à la ligne, tabulations, insécables…). */
const SEPARATEURS = ["\n", " ", "\t", " ", "  ", ", ", ". ", "\n\n", "  "];

/** Assemble des mots avec des séparateurs variés, choisis de façon déterministe. */
export function joinSeps(words: string[], seed: number): string {
  const next = rng(seed);
  let out = "";
  words.forEach((w, i) => {
    if (i > 0) out += SEPARATEURS[Math.floor(next() * SEPARATEURS.length)];
    out += w;
  });
  return out;
}

export function join(words: string[]): string {
  return words.join(" ");
}

export function mkSource(id: string, text: string, over: Partial<EngineSource> = {}): EngineSource {
  return { id, kind: "SITE_DOCUMENT", label: `Texte ${id}`, url: null, documentId: `doc-${id}`, position: null, text, ...over };
}

/** Vrai si la chaîne contient une moitié de paire de substituts isolée. */
export function hasLoneSurrogate(s: string): boolean {
  return /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(s);
}

/** Suite de mots (lettres/chiffres) d'un fragment, sans accents ni casse : pour comparer des extraits de passages. */
export function wordsOf(fragment: string): string[] {
  return (fragment.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu)) ?? [];
}
