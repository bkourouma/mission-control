/**
 * Similarité de textes (lot A pages) : fonctions PURES, sans réseau ni base. Sert à `comparer_pages` : deux pages d'un même site se
 * ressemblent-elles assez pour se concurrencer sur Google ?
 *
 * Ce que ce module mesure : le recouvrement des mots et des suites de mots (shingles), une empreinte simhash. Il NE mesure PAS une
 * cannibalisation : celle-ci se constate dans Search Console (mêmes requêtes qui font alterner deux pages). Le niveau renvoyé par
 * `indicationCannibalisation` est donc une INDICATION à confirmer, jamais un verdict.
 */
import { computeSimhash, hammingDistance, simhashWords } from "@/lib/seo/audit/simhash";

// ── Seuils de l'indication (nommés, ajustables, expliqués) ────────────────────────────────

/** Recouvrement de shingles (suites de 3 mots) à partir duquel les deux textes sont quasi des doublons : niveau FORT. */
export const SEUIL_SHINGLES_FORT = 0.6;
/** Recouvrement de shingles à partir duquel une part notable du texte est reprise telle quelle : niveau POSSIBLE. */
export const SEUIL_SHINGLES_POSSIBLE = 0.3;
/** Recouvrement du vocabulaire (mots distincts) à partir duquel les deux pages parlent du même sujet : niveau POSSIBLE. */
export const SEUIL_MOTS_POSSIBLE = 0.5;
/** Sous ce nombre de mots, sur l'une OU l'autre page, la mesure n'est pas fiable : niveau FAIBLE, « texte trop court pour juger ». */
export const MOTS_MINIMUM_COMPARAISON = 30;
/** Taille des shingles (nombre de mots consécutifs). */
export const TAILLE_SHINGLE = 3;

export type NiveauCannibalisation = "FORT" | "POSSIBLE" | "FAIBLE";

const arrondi3 = (n: number): number => Math.round(n * 1000) / 1000;

// ── Textes ────────────────────────────────────────────────────────────────────────────────

/** Mots d'un texte, en minuscules (même découpage que l'empreinte simhash de l'audit). */
export function mots(texte: string): string[] {
  return simhashWords(texte);
}

/** Indice de Jaccard de deux ensembles : |A ∩ B| / |A ∪ B| ; 0 si les deux sont vides. Non arrondi. */
export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  const [petit, grand] = a.size <= b.size ? [a, b] : [b, a];
  let communs = 0;
  for (const x of petit) if (grand.has(x)) communs++;
  const union = a.size + b.size - communs;
  return union === 0 ? 0 : communs / union;
}

/** Ensemble des suites de `n` mots consécutifs. Moins de `n` mots : un seul shingle (le texte entier) s'il y a au moins un mot. */
export function shingles(listeMots: readonly string[], n: number = TAILLE_SHINGLE): Set<string> {
  const sortie = new Set<string>();
  if (listeMots.length === 0) return sortie;
  if (listeMots.length < n) {
    sortie.add(listeMots.join(" "));
    return sortie;
  }
  for (let i = 0; i + n <= listeMots.length; i++) sortie.add(listeMots.slice(i, i + n).join(" "));
  return sortie;
}

export interface ComparaisonTextes {
  /** Jaccard du vocabulaire (mots distincts), 0 à 1, 3 décimales. */
  jaccardMots: number;
  /** Jaccard des shingles de 3 mots, 0 à 1, 3 décimales. */
  jaccardShingles: number;
  /** Nombre de mots (avec répétitions) de chaque texte. */
  motsA: number;
  motsB: number;
  /** Nombre de mots distincts présents dans les deux textes. */
  motsCommuns: number;
  /** Distance de Hamming entre les empreintes simhash (0 = identiques, 64 = opposées) ; null si un texte est vide. */
  simhashDistance: number | null;
}

/** Compare deux textes : recouvrement des mots, des shingles, distance simhash. */
export function comparerTextes(texteA: string, texteB: string): ComparaisonTextes {
  const motsA = mots(texteA);
  const motsB = mots(texteB);
  const ensA = new Set(motsA);
  const ensB = new Set(motsB);
  let motsCommuns = 0;
  for (const m of ensA) if (ensB.has(m)) motsCommuns++;
  const hashA = computeSimhash(texteA);
  const hashB = computeSimhash(texteB);
  return {
    jaccardMots: arrondi3(jaccard(ensA, ensB)),
    jaccardShingles: arrondi3(jaccard(shingles(motsA), shingles(motsB))),
    motsA: motsA.length,
    motsB: motsB.length,
    motsCommuns,
    simhashDistance: hashA && hashB ? hammingDistance(hashA, hashB) : null,
  };
}

// ── Titres ────────────────────────────────────────────────────────────────────────────────

/** Normalisation d'un titre ou H1 pour l'égalité : minuscules, sans accents (NFD), ponctuation et espaces compactés. */
export function normaliserTitre(texte: string): string {
  return texte
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Éléments communs de deux listes de textes, comparés après normalisation ; renvoie la forme d'origine de la première liste, sans doublon. */
export function communsNormalises(a: readonly string[], b: readonly string[]): string[] {
  const dansB = new Set(b.map(normaliserTitre).filter((t) => t !== ""));
  const vus = new Set<string>();
  const sortie: string[] = [];
  for (const texte of a) {
    const n = normaliserTitre(texte);
    if (n === "" || !dansB.has(n) || vus.has(n)) continue;
    vus.add(n);
    sortie.push(texte);
  }
  return sortie;
}

// ── Indication de cannibalisation ─────────────────────────────────────────────────────────

export interface EntreeIndication {
  /** Vrai si les deux title sont égaux après normalisation. */
  titresCommuns: boolean;
  /** Nombre de H1 communs (après normalisation). */
  h1Communs: number;
  jaccardShingles: number;
  jaccardMots: number;
  /** Nombre de mots de chaque texte ; facultatif (si absent, la règle « texte trop court » n'est pas appliquée). */
  motsA?: number;
  motsB?: number;
}

export interface IndicationCannibalisation {
  niveau: NiveauCannibalisation;
  raisons: string[];
}

/** Phrase à joindre à toute indication : ce n'est pas un verdict. */
export const AVERTISSEMENT_CANNIBALISATION =
  "Indication à confirmer avec les requêtes Search Console : une vraie cannibalisation, c'est quand les MÊMES requêtes font alterner deux pages de votre site dans les résultats. Des textes proches ne la prouvent pas.";

/**
 * Niveau d'alerte de cannibalisation, d'après la ressemblance des pages :
 * - FORT : même H1 (normalisé) OU shingles >= `SEUIL_SHINGLES_FORT` ;
 * - POSSIBLE : même title OU shingles >= `SEUIL_SHINGLES_POSSIBLE` OU mots >= `SEUIL_MOTS_POSSIBLE` ;
 * - FAIBLE sinon.
 * Textes très courts (moins de `MOTS_MINIMUM_COMPARAISON` mots sur l'une des deux pages) : FAIBLE, « texte trop court pour juger »
 * (sauf H1 identique, qui reste un signal fort indépendant de la longueur : il est listé).
 */
export function indicationCannibalisation(e: EntreeIndication): IndicationCannibalisation {
  const raisons: string[] = [];
  const pct = (n: number) => `${Math.round(n * 100)} %`;
  const courts = (e.motsA !== undefined && e.motsA < MOTS_MINIMUM_COMPARAISON) || (e.motsB !== undefined && e.motsB < MOTS_MINIMUM_COMPARAISON);
  const memeH1 = e.h1Communs > 0;

  if (courts && !memeH1) {
    return { niveau: "FAIBLE", raisons: [`texte trop court pour juger (moins de ${MOTS_MINIMUM_COMPARAISON} mots sur au moins une des deux pages)`] };
  }
  if (memeH1) raisons.push("même titre H1 sur les deux pages");
  if (e.titresCommuns) raisons.push("même balise title sur les deux pages");
  if (!courts) {
    if (e.jaccardShingles >= SEUIL_SHINGLES_FORT) raisons.push(`textes quasi identiques (${pct(e.jaccardShingles)} de suites de ${TAILLE_SHINGLE} mots en commun)`);
    else if (e.jaccardShingles >= SEUIL_SHINGLES_POSSIBLE) raisons.push(`part notable du texte reprise (${pct(e.jaccardShingles)} de suites de ${TAILLE_SHINGLE} mots en commun)`);
    if (e.jaccardMots >= SEUIL_MOTS_POSSIBLE) raisons.push(`vocabulaire très proche (${pct(e.jaccardMots)} de mots distincts en commun)`);
  }
  const fort = memeH1 || (!courts && e.jaccardShingles >= SEUIL_SHINGLES_FORT);
  const possible = e.titresCommuns || (!courts && (e.jaccardShingles >= SEUIL_SHINGLES_POSSIBLE || e.jaccardMots >= SEUIL_MOTS_POSSIBLE));
  if (fort) return { niveau: "FORT", raisons };
  if (possible) return { niveau: "POSSIBLE", raisons };
  return { niveau: "FAIBLE", raisons: ["aucun signal de ressemblance notable (titres, H1, texte)"] };
}
