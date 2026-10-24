/**
 * Présélection lexicale (sans IA) des paires phrase du texte <-> phrase d'une source, candidates à une reformulation.
 *
 * Fonction pure et déterministe : découpage en phrases, mots de contenu (sans mots vides, racinisés très légèrement),
 * index inversé racine -> phrases de sources, similarité (recouvrement + Jaccard), une seule source par phrase.
 */
import { tokenize, type Token } from "../engine/tokenize";
import { PARAPHRASE_MAX_PAIRS } from "../types";
import { MAX_SENTENCE_CHARS, MAX_SENTENCE_WORDS, MIN_SENTENCE_WORDS, type CandidatePair, type PreselectInput } from "./types";

/** Racines communes minimales entre deux phrases. */
const MIN_COMMON_STEMS = 4;
/** Recouvrement minimal |A∩B| / min(|A|,|B|). */
const MIN_OVERLAP = 0.45;
/** Pondération du score : recouvrement et Jaccard (somme = 1). */
const OVERLAP_WEIGHT = 0.6;
const JACCARD_WEIGHT = 0.4;
/** Au-delà, un couple dont la suite de mots est identique est une copie exacte (traitée ailleurs). */
const NEAR_IDENTICAL = 0.98;
/** Une racine présente dans plus de phrases de sources que ce plafond n'alimente pas la recherche de candidats (vitesse). */
const MAX_POSTINGS = 64;
/** Nombre minimal de racines rares partagées pour qu'une phrase de source soit examinée de près. */
const MIN_INDEXED_HITS = 2;
/** Longueur minimale d'un mot de contenu et d'une racine. */
const MIN_WORD_LENGTH = 3;
const MIN_STEM_LENGTH = 4;

const STOP_WORDS = new Set(
  (
    "le la les un une des du de d l au aux et ou ni mais donc or car que qui quoi dont ou ce cet cette ces se sa son ses " +
    "leur leurs mon ma mes ton ta tes notre nos votre vos nous vous il elle ils elles on je tu me te lui eux y en " +
    "est sont etre etait etaient sera seront serait ete suis es sommes etes fut soit sois " +
    "ai as a avons avez ont avait avaient aura auront aurait avoir eu eue eus " +
    "dans par pour sur sous avec sans chez vers entre contre depuis pendant avant apres selon comme lors " +
    "plus moins tres aussi ainsi alors puis encore deja tout tous toute toutes meme autre autres tel telle tels telles " +
    "ne pas non peu bien fait faire fais font faut peut peuvent doit doivent cela ceci celui celle ceux celles " +
    "quand si car hui lorsque puisque quel quelle quels quelles chaque quelque quelques"
  ).split(/\s+/),
);

/** Suffixes retirés (le plus long d'abord), en gardant une racine d'au moins MIN_STEM_LENGTH lettres. */
const SUFFIXES = ["ements", "ement", "ations", "ation", "ateurs", "ateur", "eurs", "eur", "ees", "es", "er", "e", "s", "x"];

/** Racinisation française très légère (pluriels, féminins, quelques dérivations courantes). */
export function stemWord(word: string): string {
  for (const suffix of SUFFIXES) {
    if (word.endsWith(suffix) && word.length - suffix.length >= MIN_STEM_LENGTH) {
      return word.slice(0, word.length - suffix.length);
    }
  }
  return word;
}

/** Mot de contenu racinisé d'un mot normalisé (apostrophes internes : on garde le dernier segment), ou null. */
function contentStem(norm: string): string | null {
  const cut = norm.lastIndexOf("'");
  const word = cut >= 0 ? norm.slice(cut + 1) : norm;
  if (word.length < MIN_WORD_LENGTH || STOP_WORDS.has(word)) return null;
  const stem = stemWord(word);
  return stem.length >= MIN_WORD_LENGTH ? stem : null;
}

const ABBREVIATIONS = new Set([
  "m", "mm", "mme", "mmes", "mlle", "mlles", "dr", "pr", "me", "mgr", "st", "ste", "cf", "env", "ex", "vs", "fig", "tel",
  "av", "bd", "ch", "vol", "art", "chap", "sec", "min", "max", "approx", "hab", "dept", "no", "tt", "p", "pp",
]);

const TERMINATORS = ".!?…";
const CLOSERS = "»)]\"”’";

function isSpace(ch: string): boolean {
  return /\s/.test(ch);
}

/** Premier caractère non blanc à partir de `from`, ou "" en fin de texte. */
function nextNonSpace(text: string, from: number): string {
  let i = from;
  while (i < text.length && isSpace(text[i])) i++;
  return i < text.length ? text[i] : "";
}

/** Le point à l'indice `dot` termine-t-il vraiment une phrase (et non une abréviation) ? */
function dotEndsSentence(text: string, dot: number, after: number): boolean {
  const next = nextNonSpace(text, after);
  const before = /([\p{L}\p{N}°]+)$/u.exec(text.slice(Math.max(0, dot - 16), dot));
  if (before) {
    const word = before[1];
    const lower = word.toLowerCase();
    if (lower === "etc") return next === "" || /\p{Lu}/u.test(next);
    if (word.length === 1 && /\p{Lu}/u.test(word)) return false; // initiale : « J. Dupont »
    if (ABBREVIATIONS.has(lower)) return false;
  }
  // Minuscule juste après : la phrase continue (« M. dupont », « env. cinq »).
  if (next !== "" && /\p{Ll}/u.test(next)) return false;
  return true;
}

/** Phrases de `text` : intervalles [start, end) UTF-16, sans espace de bord, non vides, dans l'ordre. */
export function splitSentences(text: string): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  const push = (a: number, b: number) => {
    let s = a;
    let e = b;
    while (s < e && isSpace(text[s])) s++;
    while (e > s && isSpace(text[e - 1])) e--;
    if (e > s) out.push({ start: s, end: e });
  };
  let from = 0;
  const n = text.length;
  for (let i = 0; i < n; i++) {
    const ch = text[i];
    if (ch === "\n" || ch === "\r") {
      push(from, i);
      from = i + 1;
      continue;
    }
    if (!TERMINATORS.includes(ch)) continue;
    let j = i + 1;
    while (j < n && TERMINATORS.includes(text[j])) j++;
    const terminatorsEnd = j;
    while (j < n && CLOSERS.includes(text[j])) j++;
    if (j < n && !isSpace(text[j])) {
      i = terminatorsEnd - 1; // « 3.5 », « www.x.fr » : pas une fin de phrase
      continue;
    }
    if (ch === "." && terminatorsEnd === i + 1 && !dotEndsSentence(text, i, j)) {
      i = j - 1;
      continue;
    }
    push(from, j);
    from = j;
    i = j - 1;
  }
  push(from, n);
  return out;
}

interface SentenceInfo {
  start: number;
  end: number;
  wordCount: number;
  /** Racines distinctes (identifiants internes). */
  stems: number[];
  stemSet: Set<number>;
  /** Mots normalisés, pour la comparaison de suites. */
  tokens: Token[];
  first: number;
  last: number;
}

/** Phrases retenues d'un texte (taille, citations), avec leurs racines. */
function analyzeText(text: string, intern: Map<string, number>): SentenceInfo[] {
  const result: SentenceInfo[] = [];
  const sentences = splitSentences(text);
  if (sentences.length === 0) return result;
  const tokens = tokenize(text);
  let t = 0;
  for (const s of sentences) {
    while (t < tokens.length && tokens[t].start < s.start) t++;
    const first = t;
    let quoted = 0;
    while (t < tokens.length && tokens[t].end <= s.end) {
      if (tokens[t].quoted) quoted++;
      t++;
    }
    const wordCount = t - first;
    if (wordCount < MIN_SENTENCE_WORDS || wordCount > MAX_SENTENCE_WORDS) continue;
    if (s.end - s.start > MAX_SENTENCE_CHARS) continue;
    if (quoted * 2 >= wordCount) continue;
    const stemSet = new Set<number>();
    const stems: number[] = [];
    for (let k = first; k < t; k++) {
      const stem = contentStem(tokens[k].norm);
      if (stem === null) continue;
      let id = intern.get(stem);
      if (id === undefined) {
        id = intern.size;
        intern.set(stem, id);
      }
      if (!stemSet.has(id)) {
        stemSet.add(id);
        stems.push(id);
      }
    }
    result.push({ start: s.start, end: s.end, wordCount, stems, stemSet, tokens, first, last: t });
  }
  return result;
}

function sequenceKey(s: SentenceInfo): string {
  const words: string[] = [];
  for (let k = s.first; k < s.last; k++) words.push(s.tokens[k].norm);
  return words.join(" ");
}

function overlapsCopied(start: number, end: number, copied: PreselectInput["copied"]): boolean {
  for (const c of copied) {
    if (c.end > c.start && c.start < end && c.end > start) return true;
  }
  return false;
}

interface Scored {
  textIdx: number;
  sourceIdx: number;
  sourceSentence: number;
  similarity: number;
}

export function preselectPairs(input: PreselectInput): CandidatePair[] {
  try {
    return run(input);
  } catch {
    return [];
  }
}

function run(input: PreselectInput): CandidatePair[] {
  const maxPairs = input.maxPairs === undefined ? PARAPHRASE_MAX_PAIRS : Math.floor(input.maxPairs);
  if (!(maxPairs > 0)) return [];
  if (typeof input.text !== "string" || input.text.length === 0 || !input.sources || input.sources.length === 0) return [];

  const intern = new Map<string, number>();
  const copied = input.copied ?? [];
  const eligible = analyzeText(input.text, intern)
    .map((info, order) => ({ info, order }))
    .filter(({ info }) => info.stems.length >= MIN_COMMON_STEMS && !overlapsCopied(info.start, info.end, copied));
  if (eligible.length === 0) return [];

  // Phrases de sources (numérotation globale : ordre des sources, puis position) et index inversé.
  const sourceSentences: { sourceIdx: number; info: SentenceInfo; text: string }[] = [];
  const postings = new Map<number, number[]>();
  input.sources.forEach((source, sourceIdx) => {
    const sourceText = typeof source.text === "string" ? source.text : "";
    if (sourceText.length === 0) return;
    for (const info of analyzeText(sourceText, intern)) {
      if (info.stems.length < MIN_COMMON_STEMS) continue;
      const global = sourceSentences.length;
      sourceSentences.push({ sourceIdx, info, text: sourceText });
      for (const stem of info.stems) {
        let list = postings.get(stem);
        if (list === undefined) {
          list = [];
          postings.set(stem, list);
        }
        list.push(global);
      }
    }
  });
  if (sourceSentences.length === 0) return [];

  const hits = new Int32Array(sourceSentences.length);
  const scored: Scored[] = [];
  for (const { info: a, order } of eligible) {
    const touched: number[] = [];
    for (const stem of a.stems) {
      const list = postings.get(stem);
      if (list === undefined || list.length > MAX_POSTINGS) continue;
      for (const g of list) {
        if (hits[g] === 0) touched.push(g);
        hits[g]++;
      }
    }
    touched.sort((x, y) => x - y);
    let best: { g: number; similarity: number } | null = null;
    for (const g of touched) {
      const indexed = hits[g];
      hits[g] = 0;
      if (indexed < MIN_INDEXED_HITS) continue;
      const b = sourceSentences[g].info;
      let common = 0;
      for (const stem of b.stems) if (a.stemSet.has(stem)) common++;
      if (common < MIN_COMMON_STEMS) continue;
      const overlap = common / Math.min(a.stems.length, b.stems.length);
      if (overlap < MIN_OVERLAP) continue;
      const jaccard = common / (a.stems.length + b.stems.length - common);
      const similarity = OVERLAP_WEIGHT * overlap + JACCARD_WEIGHT * jaccard;
      // `touched` est trié : en cas d'égalité, la source d'ordre le plus bas puis la phrase la plus tôt l'emportent.
      if (best === null || similarity > best.similarity) best = { g, similarity };
    }
    if (best === null) continue;
    const b = sourceSentences[best.g];
    if (best.similarity >= NEAR_IDENTICAL && sequenceKey(a) === sequenceKey(b.info)) continue; // copie exacte
    scored.push({ textIdx: order, sourceIdx: b.sourceIdx, sourceSentence: best.g, similarity: best.similarity });
  }

  const byOrder = new Map(eligible.map(({ info, order }) => [order, info]));
  scored.sort(
    (x, y) =>
      y.similarity - x.similarity ||
      (byOrder.get(x.textIdx)?.start ?? 0) - (byOrder.get(y.textIdx)?.start ?? 0) ||
      x.sourceIdx - y.sourceIdx,
  );
  const kept = scored.slice(0, maxPairs);
  kept.sort((x, y) => (byOrder.get(x.textIdx)?.start ?? 0) - (byOrder.get(y.textIdx)?.start ?? 0));

  return kept.map((pair, index) => {
    const a = byOrder.get(pair.textIdx) as SentenceInfo;
    const b = sourceSentences[pair.sourceSentence];
    return {
      id: index + 1,
      start: a.start,
      end: a.end,
      text: input.text.slice(a.start, a.end),
      wordCount: a.wordCount,
      sourceId: input.sources[b.sourceIdx].id,
      sourceText: b.text.slice(b.info.start, b.info.end),
      similarity: Math.round(pair.similarity * 1000) / 1000,
    };
  });
}
