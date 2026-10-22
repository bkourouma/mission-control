/**
 * Statistiques locales d'un brief de contenu : longueur conseillée, lisibilité, intertitres fréquents, termes à employer,
 * sujets traités par les pages concurrentes. Aucun appel au modèle, aucun accès réseau ni base : fonctions pures et déterministes
 * (mêmes entrées, même résultat, quel que soit l'ordre d'exécution).
 */
import { normalizeToken, wordTokens, type WordToken } from "./french-text";
import { kandelMolesIndex as kandelMolesFromStats, mergeReadabilityStats, sentenceReadabilityStats } from "./scoring/readability";
import { splitSentences } from "./scoring/sentences";
import {
  DEFAULT_WORD_COUNT,
  WORD_COUNT_BOUNDS,
  readabilityLevel,
  topicIdFromLabel,
  type BriefReadability,
  type BriefTerm,
  type BriefTopic,
  type BriefWordCount,
} from "./types";

/* -------------------------------------------------------------------------- */
/* Quantiles et longueur                                                       */
/* -------------------------------------------------------------------------- */

/** Quantile `q` (0 à 1) d'une liste TRIÉE par ordre croissant, par interpolation linéaire. Liste vide : 0. */
export function quantile(sorted: number[], q: number): number {
  const n = sorted.length;
  if (n === 0) return 0;
  if (n === 1) return sorted[0];
  const clamped = Math.min(1, Math.max(0, Number.isFinite(q) ? q : 0));
  const position = (n - 1) * clamped;
  const low = Math.floor(position);
  const high = Math.ceil(position);
  if (low === high) return sorted[low];
  return sorted[low] + (sorted[high] - sorted[low]) * (position - low);
}

const roundToTen = (value: number) => Math.round(value / 10) * 10;
const clampBounds = (value: number) => Math.min(WORD_COUNT_BOUNDS.max, Math.max(WORD_COUNT_BOUNDS.min, value));

/**
 * Longueur conseillée à partir du nombre de mots des pages concurrentes : médiane = cible, premier quartile = minimum,
 * troisième quartile = maximum, bornés à `WORD_COUNT_BOUNDS` et arrondis à la dizaine. Aucune page : longueur par défaut.
 * Une seule page : de 80 % à 125 % de sa longueur. Les valeurs non numériques ou négatives sont ignorées.
 */
export function computeWordCountRange(counts: number[]): BriefWordCount {
  const values = (counts ?? []).filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  if (values.length === 0) return { ...DEFAULT_WORD_COUNT };
  let min: number;
  let target: number;
  let max: number;
  if (values.length === 1) {
    target = values[0];
    min = target * 0.8;
    max = target * 1.25;
  } else {
    min = quantile(values, 0.25);
    target = quantile(values, 0.5);
    max = quantile(values, 0.75);
  }
  // Les opérations suivantes sont croissantes : min <= target <= max reste vrai.
  const shape = (v: number) => roundToTen(clampBounds(v));
  return { min: shape(min), target: shape(target), max: shape(max) };
}

/* -------------------------------------------------------------------------- */
/* Lisibilité                                                                  */
/* -------------------------------------------------------------------------- */

const MIN_WORDS_FOR_READABILITY = 20;
const round1 = (value: number) => Math.round(value * 10) / 10;

/**
 * Indice de lisibilité de Kandel et Moles, calculé comme celui des notes en direct (mêmes phrases, mêmes syllabes) :
 * 207 − 1,015 × (mots / phrases) − 73,6 × (syllabes / mots). Plus l'indice est haut, plus le texte est facile.
 * Renvoie null en dessous de 20 mots (indice peu fiable). Arrondi au dixième.
 */
export function kandelMolesIndex(text: string): number | null {
  if (!text) return null;
  const parts = splitSentences(text).map((span) => sentenceReadabilityStats(text.slice(span.start, span.end)));
  const stats = mergeReadabilityStats(parts);
  if (stats.words < MIN_WORDS_FOR_READABILITY) return null;
  const index = kandelMolesFromStats(stats);
  return Number.isFinite(index) ? round1(index) : null;
}

/** Lisibilité moyenne de plusieurs textes. Aucun texte exploitable (moins de 20 mots chacun) : 60, « assez facile ». */
export function averageReadability(texts: string[]): BriefReadability {
  const indexes: number[] = [];
  for (const text of texts ?? []) {
    const index = kandelMolesIndex(text);
    if (index !== null) indexes.push(index);
  }
  if (indexes.length === 0) return { index: 60, level: "fairly_easy" };
  const index = round1(indexes.reduce((sum, v) => sum + v, 0) / indexes.length);
  return { index, level: readabilityLevel(index).id };
}

/* -------------------------------------------------------------------------- */
/* Intertitres                                                                 */
/* -------------------------------------------------------------------------- */

const DEFAULT_HEADINGS_LIMIT = 15;

function headingKey(text: string): string {
  return normalizeToken(text)
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Intertitres (H2 et H3) les plus souvent repris par les pages : regroupés après normalisation (casse, accents, ponctuation),
 * classés par nombre de pages qui les portent (une page compte une fois), puis par ordre alphabétique.
 * Le libellé retenu est la première écriture rencontrée ; le niveau est le plus fréquent (H2 en cas d'égalité).
 */
export function mostFrequentHeadings(
  pages: { headings: { level: 2 | 3; text: string }[] }[],
  limit = DEFAULT_HEADINGS_LIMIT,
): { level: 2 | 3; text: string; pages: number }[] {
  const groups = new Map<string, { text: string; levels: { 2: number; 3: number }; pages: number }>();
  for (const page of pages ?? []) {
    const seenInPage = new Set<string>();
    for (const heading of page?.headings ?? []) {
      const text = (heading?.text ?? "").replace(/\s+/g, " ").trim();
      const key = headingKey(text);
      if (!key) continue;
      let group = groups.get(key);
      if (!group) {
        group = { text, levels: { 2: 0, 3: 0 }, pages: 0 };
        groups.set(key, group);
      }
      group.levels[heading.level === 3 ? 3 : 2] += 1;
      if (!seenInPage.has(key)) {
        seenInPage.add(key);
        group.pages += 1;
      }
    }
  }
  const max = Math.max(0, Math.floor(limit));
  return [...groups.entries()]
    .map(([key, g]) => ({ key, level: (g.levels[3] > g.levels[2] ? 3 : 2) as 2 | 3, text: g.text, pages: g.pages }))
    .sort((a, b) => b.pages - a.pages || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .slice(0, max)
    .map(({ level, text, pages: count }) => ({ level, text, pages: count }));
}

/* -------------------------------------------------------------------------- */
/* Termes                                                                      */
/* -------------------------------------------------------------------------- */

const DEFAULT_TERMS_LIMIT = 30;
const MAX_NGRAM = 3;
/** Ponctuation qui interrompt un groupe de mots : un terme ne la traverse jamais. */
const SEGMENT_BREAK = /[\n\r.!?;:,()[\]«»"“”…—–]+/;

interface Gram {
  key: string;
  surface: string;
  words: number;
}

/** Écrit un terme : les élisions se recollent au mot suivant (« stratégie d'entreprise »). */
function joinSurface(tokens: WordToken[]): string {
  let out = "";
  tokens.forEach((t, i) => {
    out += t.surface;
    if (i < tokens.length - 1) out += t.elision ? "'" : " ";
  });
  return out;
}

/** Mots et groupes de 2 à 3 mots (sans mot vide aux extrémités) d'un texte, avec leur clé de regroupement (radicaux). */
function gramsOf(text: string): { grams: Gram[]; words: number } {
  const grams: Gram[] = [];
  let words = 0;
  for (const segment of text.split(SEGMENT_BREAK)) {
    if (!segment.trim()) continue;
    const all = wordTokens(segment);
    words += all.filter((t) => !t.elision).length;
    // Un nombre interrompt le groupe, comme la ponctuation.
    const runs: WordToken[][] = [[]];
    for (const t of all) {
      if (t.number) runs.push([]);
      else runs[runs.length - 1].push(t);
    }
    for (const run of runs) {
      for (let i = 0; i < run.length; i++) {
        for (let n = 1; n <= MAX_NGRAM && i + n <= run.length; n++) {
          const slice = run.slice(i, i + n);
          const first = slice[0];
          const last = slice[n - 1];
          if (first.stop || last.stop) continue;
          if (n === 1 ? first.norm.length < 3 : first.norm.length < 2 || last.norm.length < 2) continue;
          grams.push({ key: slice.map((t) => t.stem).join(" "), surface: joinSurface(slice), words: slice.filter((t) => !t.elision).length });
        }
      }
    }
  }
  return { grams, words };
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return quantile(sorted, 0.5);
}

/**
 * Termes à employer dans un texte qui vise `keyword`, d'après les textes des pages concurrentes.
 *
 * - candidats : mots, et groupes de 2 à 3 mots sans mot vide en tête ni en queue ; pluriels et féminins courants regroupés ;
 * - un terme doit figurer dans au moins 2 pages (1 s'il n'y a qu'une page lisible) ;
 * - poids (0 à 1) : part des pages qui l'emploient, pondérée par la longueur du terme (de 2/3 pour un mot à 1 pour trois mots) ;
 * - occurrences conseillées : médiane, sur les pages qui l'emploient, du nombre d'occurrences ramené à 1 000 mots, arrondie (au moins 1) ;
 * - le mot-clé cible, ses mots seuls, et les termes qui n'ajoutent rien à un groupe plus long (mêmes occurrences) sont écartés ;
 * - tri par poids décroissant puis ordre alphabétique : résultat identique à chaque appel.
 */
export function extractTerms(pageTexts: string[], keyword: string, opts?: { limit?: number }): BriefTerm[] {
  const limit = Math.max(0, Math.floor(opts?.limit ?? DEFAULT_TERMS_LIMIT));
  if (limit === 0) return [];

  interface TermStats {
    surfaces: Map<string, number>;
    perPage: { count: number; words: number }[];
    total: number;
    words: number;
  }
  const stats = new Map<string, TermStats>();
  let pageCount = 0;

  for (const text of pageTexts ?? []) {
    const { grams, words } = gramsOf(text ?? "");
    if (words === 0) continue;
    pageCount += 1;
    const counts = new Map<string, number>();
    for (const g of grams) {
      counts.set(g.key, (counts.get(g.key) ?? 0) + 1);
      let s = stats.get(g.key);
      if (!s) {
        s = { surfaces: new Map(), perPage: [], total: 0, words: g.words };
        stats.set(g.key, s);
      }
      s.surfaces.set(g.surface, (s.surfaces.get(g.surface) ?? 0) + 1);
      s.total += 1;
    }
    for (const [key, count] of counts) stats.get(key)!.perPage.push({ count, words });
  }
  if (pageCount === 0) return [];

  const minPages = pageCount >= 2 ? 2 : 1;
  const kept = new Map<string, TermStats>();
  for (const [key, s] of stats) if (s.perPage.length >= minPages) kept.set(key, s);

  // Mot-clé cible et ses mots seuls.
  const excluded = new Set<string>();
  const keywordTokens = wordTokens(keyword ?? "").filter((t) => !t.number);
  if (keywordTokens.length > 0) {
    excluded.add(keywordTokens.map((t) => t.stem).join(" "));
    for (const t of keywordTokens) if (!t.stop) excluded.add(t.stem);
  }

  // Un terme contenu dans un groupe plus long qui revient aussi souvent que lui n'apporte rien : on garde le groupe long.
  const subsumed = new Set<string>();
  for (const [key, s] of kept) {
    const parts = key.split(" ");
    if (parts.length < 2) continue;
    for (let size = 1; size < parts.length; size++) {
      for (let from = 0; from + size <= parts.length; from++) {
        const sub = parts.slice(from, from + size).join(" ");
        if (stats.get(sub)?.total === s.total) subsumed.add(sub);
      }
    }
  }

  const terms: BriefTerm[] = [];
  for (const [key, s] of kept) {
    if (excluded.has(key) || subsumed.has(key)) continue;
    const surface = [...s.surfaces.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0][0];
    const lengthFactor = (1 + 0.25 * (s.words - 1)) / 1.5;
    const weight = Math.min(1, Math.round((s.perPage.length / pageCount) * lengthFactor * 1000) / 1000);
    const rate = median(s.perPage.map((p) => (p.count / p.words) * 1000));
    terms.push({ term: surface, weight, occurrences: Math.max(1, Math.round(rate)) });
  }
  terms.sort((a, b) => b.weight - a.weight || (a.term < b.term ? -1 : a.term > b.term ? 1 : 0));
  return terms.slice(0, limit);
}

/* -------------------------------------------------------------------------- */
/* Sujets                                                                      */
/* -------------------------------------------------------------------------- */

interface PageIndex {
  url: string;
  stems: string[];
  positions: Map<string, number[]>;
}

function indexPage(url: string, text: string): PageIndex {
  const stems = wordTokens(text ?? "").map((t) => t.stem);
  const positions = new Map<string, number[]>();
  stems.forEach((stem, i) => {
    const list = positions.get(stem);
    if (list) list.push(i);
    else positions.set(stem, [i]);
  });
  return { url, stems, positions };
}

/** Vrai si la suite de radicaux figure, dans cet ordre et sans trou, dans la page. */
function pageHasSequence(page: PageIndex, sequence: string[]): boolean {
  const starts = page.positions.get(sequence[0]);
  if (!starts) return false;
  return starts.some((start) => sequence.every((stem, offset) => page.stems[start + offset] === stem));
}

/**
 * Pour chaque sujet, les pages qui le traitent : une page traite un sujet si au moins la moitié de ses termes (arrondie au-dessus,
 * un au minimum) y figurent. Comparaison sur les mots normalisés réduits à leur radical léger ; une expression de plusieurs mots
 * doit apparaître telle quelle, dans l'ordre. Les identifiants sont uniques (« -2 », « -3 » en cas de libellé en double).
 */
export function matchTopicsToPages(topics: { label: string; terms: string[] }[], pages: { url: string; text: string }[]): BriefTopic[] {
  const indexed = (pages ?? []).map((p) => indexPage(p.url, p.text));
  const usedIds = new Set<string>();
  return (topics ?? []).map((topic, index) => {
    const label = (topic.label ?? "").trim();
    const base = topicIdFromLabel(label, index);
    let id = base;
    for (let n = 2; usedIds.has(id); n++) id = `${base}-${n}`;
    usedIds.add(id);

    const terms = (topic.terms ?? []).map((t) => (t ?? "").trim()).filter(Boolean);
    const sequences = terms.map((t) => wordTokens(t).map((w) => w.stem));
    const required = Math.max(1, Math.ceil(terms.length / 2));
    const urls = new Set<string>();
    for (const page of indexed) {
      let found = 0;
      for (const sequence of sequences) if (sequence.length > 0 && pageHasSequence(page, sequence)) found += 1;
      if (found >= required) urls.add(page.url);
    }
    const sorted = [...urls].sort();
    return { id, label, terms, urls: sorted, pageCount: sorted.length };
  });
}
