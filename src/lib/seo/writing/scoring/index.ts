/**
 * Notes en direct de l'assistant de rédaction : point d'entrée unique, utilisable dans le navigateur (éditeur) et
 * sur le serveur (moteur de rédaction). Fonctions pures, sans import serveur.
 *
 *   import { scoreContent, analyzeContent } from "@/lib/seo/writing/scoring";
 *   const scores = scoreContent({ html: editor.getHTML(), brief, title, keyword, siteDomain });   // ContentScores
 *   const { scores, details } = analyzeContent({ ... });   // + positions pour l'éditeur
 *
 * ENTRÉE (`ScoreContentInput`, model.ts) : HTML de l'éditeur (ou texte brut), `ContentBrief`, et en option le titre
 * de la page, le mot-clé cible (défaut : celui du brief), le domaine du site (liens internes), les adresses des pages connues du site (`knownInternalUrls`, facultatif : seuls
 * les liens vers ces pages comptent comme internes) et le ton visé
 * (défaut : celui du brief).
 *
 * SORTIE : exactement `ContentScores` de ../types.ts, sans champ ajouté. Les informations dont l'éditeur a besoin en
 * plus (positions des phrases, ton de chaque phrase, détail des contrôles) sont dans `details`.
 *
 * FORMULES
 * - Score de contenu (topics.ts) : pour chaque sujet du top 10, couverture pondérée de ses termes (un terme compte
 *   pour 1 s'il apparaît tel quel, 0,6 si ses mots sont présents dans une même phrase mais séparés ; poids du terme
 *   = 0,5 + 0,5 × son poids dans le brief). Note du sujet = couverture / 0,7, plafonnée à 100 ; « couvert » à partir
 *   de 50. Note globale = moyenne des sujets pondérée par le nombre de pages du top 10 qui le traitent.
 * - SEO (seo.ts) : dix contrôles (pass 1, warn 0,5, fail 0), note = moyenne des contrôles applicables × 100.
 *   Densité du mot-clé = occurrences × mots du mot-clé / mots du texte × 100 ; avertissement au-delà de 2,5 %,
 *   bourrage au-delà de 4 % (KEYWORD_DENSITY du contrat).
 * - Lisibilité (readability.ts) : indice de Kandel et Moles, 207 − 1,015 × (mots / phrases) − 73,6 × (syllabes /
 *   mots), sur les phrases du corps du texte (les titres sont exclus) ; niveaux READABILITY_LEVELS du contrat ;
 *   comparaison avec l'indice moyen du top 10 porté par le brief.
 * - Ton (tone.ts) : heuristique locale par phrase (lexique, tutoiement, ponctuation, longueur, subordonnées), niveau
 *   global = moyenne pondérée par le nombre de mots ; les phrases les plus éloignées du ton visé sont remontées.
 * - Surlignage : chaque phrase (titres compris) reçoit le sujet pour lequel elle réunit le plus de poids de termes.
 *
 * POSITIONS. Le texte brut de référence est `details.text` : le texte des blocs (paragraphes, titres, éléments de
 * liste) joints par « \n ». `scores.topics.sentences[i].start / end` s'y rapportent. `details.highlights` ajoute le
 * numéro de bloc et la position dans le bloc ; la conversion en positions TipTap est décrite dans editor-ranges.ts
 * (`toEditorRanges`).
 *
 * PERFORMANCE. Une mise à jour à chaque frappe doit rester sous 30 ms pour 3 000 mots. Le scoreur (`createContentScorer`)
 * garde, pour chaque phrase déjà vue, ses lemmes, sa lisibilité, son ton et sa correspondance avec le brief : seule
 * la phrase modifiée est recalculée, le reste est une agrégation linéaire. Un même appel répété (même contenu, même
 * brief) renvoie le résultat précédent. Les caches sont bornés (vidés au-delà de 20 000 entrées).
 *
 * OBJETS PARTAGÉS. Les objets renvoyés (notes, détails, tableaux de phrases et de plages) sont partagés avec le cache :
 * deux appels identiques renvoient le MÊME objet. Il ne faut jamais les modifier ; pour en changer une partie, copiez-la
 * d'abord (ce n'est pas gelé avec `Object.freeze`, pour ne pas ajouter de coût à chaque frappe).
 */
import { countWords } from "../types";
import type { ContentScores, HighlightedSentence, ToneLevel } from "../types";
import { parseContent } from "./html";
import type { HighlightRange, ParsedBlock, ParsedDocument, ScoreContentInput, TextSpan } from "./model";
import { compareReadability, mergeReadabilityStats, scoreReadability, sentenceReadabilityStats } from "./readability";
import type { ReadabilityComparison } from "./readability";
import { scoreSeo } from "./seo";
import type { SeoResult } from "./seo";
import { splitSentences } from "./sentences";
import { contentLemmas } from "./text";
import { analyzeSentenceTone, scoreTone } from "./tone";
import type { SentenceTone } from "./tone";
import { aggregateContentScore, compileBrief, matchSentence, missingTopicIds } from "./topics";
import type { CompiledBrief, SentenceBriefMatch } from "./topics";

export type { ContentFormat, HighlightRange, ParsedBlock, ParsedDocument, ScoreContentInput } from "./model";
export { findRangeAt, rangesOfTopic, toEditorRanges, topicColorIndex } from "./editor-ranges";
export type { EditorRange } from "./editor-ranges";
export type { SeoResult, TermUsage } from "./seo";

/** Taille au-delà de laquelle un cache est vidé. */
const CACHE_LIMIT = 20_000;

/* -------------------------------------------------------------------------- */
/* Résultat détaillé                                                           */
/* -------------------------------------------------------------------------- */

/** Phrase analysée, avec ses positions et ses notes locales. */
export interface AnalyzedSentence extends HighlightRange {
  text: string;
  /** Vrai pour une phrase de titre (exclue de la lisibilité et du ton). */
  heading: boolean;
  /** Niveau de ton de la phrase (1 à 5), null pour un titre. */
  toneLevel: ToneLevel | null;
}

export interface ScoringStats {
  wordCount: number;
  /** Phrases du corps du texte (titres exclus) : base de la lisibilité et du ton. */
  bodySentenceCount: number;
  sentenceCount: number;
  blockCount: number;
}

export interface ScoringDetails {
  /** Texte brut de référence de toutes les positions. */
  text: string;
  blocks: ParsedBlock[];
  stats: ScoringStats;
  keyword: string;
  /** Une plage par phrase, dans l'ordre du texte (positions croissantes, utilisable avec `findRangeAt`). */
  highlights: HighlightRange[];
  sentences: AnalyzedSentence[];
  /** Plages des phrases de `scores.tone.farSentences`, dans le même ordre. */
  farSentences: HighlightRange[];
  /** Identifiants des sujets du brief, dans l'ordre (couleur stable par rang). */
  topicIds: string[];
  seo: SeoResult;
  readabilityComparison: { status: ReadabilityComparison; message: string };
}

export interface ContentAnalysis {
  scores: ContentScores;
  details: ScoringDetails;
}

export interface ContentScorer {
  analyze(input: ScoreContentInput): ContentAnalysis;
  score(input: ScoreContentInput): ContentScores;
  /** Vide les caches. */
  reset(): void;
}

/* -------------------------------------------------------------------------- */
/* Scoreur à cache par phrase                                                  */
/* -------------------------------------------------------------------------- */

interface SentenceFacts {
  lemmas: string[];
  stats?: { words: number; syllables: number };
  tone?: SentenceTone;
  matchSignature?: string;
  match?: SentenceBriefMatch;
}

function boundedSet<K, V>(map: Map<K, V>, key: K, value: V): void {
  if (map.size >= CACHE_LIMIT) map.clear();
  map.set(key, value);
}

/** Clé de tout ce que le résultat tire du brief, hors sujets et termes (déjà dans la signature compilée). */
function briefKey(input: ScoreContentInput, compiled: CompiledBrief): string {
  const { brief } = input;
  const occurrences = brief.terms.map((t) => `${t.term}:${t.occurrences}`).join("|");
  return [
    compiled.signature,
    brief.keyword,
    brief.wordCount.min,
    brief.wordCount.target,
    brief.wordCount.max,
    brief.readability.index,
    brief.sources.length,
    brief.tone,
    occurrences,
  ].join("\u0001");
}

/** Signature d'une liste d'adresses connues pour la clé de cache (calculée une seule fois par tableau). */
const knownUrlsSignatures = new WeakMap<readonly string[], string>();
function knownUrlsSignature(urls: readonly string[] | undefined): string {
  if (!urls || urls.length === 0) return "";
  let signature = knownUrlsSignatures.get(urls);
  if (signature === undefined) {
    let hash = 5381;
    for (const url of urls) for (let i = 0; i < url.length; i++) hash = ((hash * 33) ^ url.charCodeAt(i)) >>> 0;
    signature = `${urls.length}:${hash}`;
    knownUrlsSignatures.set(urls, signature);
  }
  return signature;
}

export function createContentScorer(): ContentScorer {
  const facts = new Map<string, SentenceFacts>();
  const blockSpans = new Map<string, TextSpan[]>();
  let lastKey = "";
  let lastResult: ContentAnalysis | null = null;

  function factsOf(text: string): SentenceFacts {
    let entry = facts.get(text);
    if (!entry) {
      entry = { lemmas: contentLemmas(text) };
      boundedSet(facts, text, entry);
    }
    return entry;
  }

  function spansOf(blockText: string): TextSpan[] {
    let spans = blockSpans.get(blockText);
    if (!spans) {
      spans = splitSentences(blockText);
      boundedSet(blockSpans, blockText, spans);
    }
    return spans;
  }

  function analyze(input: ScoreContentInput): ContentAnalysis {
    const compiled = compileBrief(input.brief);
    const targetTone: ToneLevel = input.targetTone ?? input.brief.tone;
    const keyword = (input.keyword ?? input.brief.keyword ?? "").trim();
    const key = [briefKey(input, compiled), input.format ?? "auto", input.title ?? "\u0000", keyword, input.siteDomain ?? "", knownUrlsSignature(input.knownInternalUrls), input.knownInternalUrlsTruncated ? "T" : "", targetTone, input.html].join(
      "\u0002",
    );
    if (lastResult && key === lastKey) return lastResult;

    const doc: ParsedDocument = parseContent(input.html ?? "", input.format ?? "auto");

    // 1. Phrases et faits locaux (mis en cache par texte de phrase).
    const sentences: AnalyzedSentence[] = [];
    const matches: SentenceBriefMatch[] = [];
    const lemmaLists: (readonly string[])[] = [];
    const bodyStats: { words: number; syllables: number }[] = [];
    const toneInputs: { text: string; tone: SentenceTone }[] = [];
    const toneSentenceIndex: number[] = [];

    for (const block of doc.blocks) {
      if (!block.text) continue;
      const heading = block.kind.length === 2 && block.kind[0] === "h";
      for (const span of spansOf(block.text)) {
        const text = block.text.slice(span.start, span.end);
        const entry = factsOf(text);
        if (entry.matchSignature !== compiled.signature || !entry.match) {
          entry.match = matchSentence(entry.lemmas, compiled);
          entry.matchSignature = compiled.signature;
        }
        const match = entry.match;
        const topicId = match.topicIndex >= 0 ? (compiled.topics[match.topicIndex]?.id ?? null) : null;
        let toneLevel: ToneLevel | null = null;
        if (!heading) {
          entry.stats ??= sentenceReadabilityStats(text);
          entry.tone ??= analyzeSentenceTone(text);
          bodyStats.push(entry.stats);
          toneInputs.push({ text, tone: entry.tone });
          toneSentenceIndex.push(sentences.length);
          toneLevel = entry.tone.level;
        }
        sentences.push({
          blockIndex: block.index,
          from: span.start,
          to: span.end,
          start: block.start + span.start,
          end: block.start + span.end,
          topicId,
          text,
          heading,
          toneLevel,
        });
        matches.push(match);
        lemmaLists.push(entry.lemmas);
      }
    }

    // 2. Notes.
    const wordCount = countWords(doc.text);
    const content = aggregateContentScore(matches, compiled);
    const seo = scoreSeo({ doc, title: input.title, keyword, siteDomain: input.siteDomain, knownInternalUrls: input.knownInternalUrls, knownInternalUrlsTruncated: input.knownInternalUrlsTruncated, brief: input.brief, wordCount, sentenceLemmas: lemmaLists });
    const readability = scoreReadability(mergeReadabilityStats(bodyStats), input.brief);
    const tone = scoreTone(toneInputs, targetTone);

    const highlights: HighlightRange[] = sentences.map((s) => ({
      blockIndex: s.blockIndex,
      from: s.from,
      to: s.to,
      start: s.start,
      end: s.end,
      topicId: s.topicId,
    }));
    const highlightedSentences: HighlightedSentence[] = sentences.map((s) => ({
      start: s.start,
      end: s.end,
      text: s.text,
      topicId: s.topicId,
    }));
    const farSentences = tone.farIndexes.map((i) => highlights[toneSentenceIndex[i]]);

    const result: ContentAnalysis = {
      scores: {
        content,
        seo: seo.score,
        readability,
        tone: tone.score,
        topics: { sentences: highlightedSentences, missingTopicIds: missingTopicIds(content) },
      },
      details: {
        text: doc.text,
        blocks: doc.blocks,
        stats: { wordCount, bodySentenceCount: toneInputs.length, sentenceCount: sentences.length, blockCount: doc.blocks.length },
        keyword,
        highlights,
        sentences,
        farSentences,
        topicIds: compiled.topics.map((t) => t.id),
        seo,
        readabilityComparison: compareReadability(readability),
      },
    };
    lastKey = key;
    lastResult = result;
    return result;
  }

  return {
    analyze,
    score: (input) => analyze(input).scores,
    reset() {
      facts.clear();
      blockSpans.clear();
      lastKey = "";
      lastResult = null;
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Points d'entrée                                                             */
/* -------------------------------------------------------------------------- */

const defaultScorer = createContentScorer();

/** Notes d'un contenu (contrat `ContentScores`). Partage un scoreur à cache : appelez-la à chaque frappe. */
export function scoreContent(input: ScoreContentInput): ContentScores {
  return defaultScorer.score(input);
}

/** Notes et positions pour l'éditeur (surlignage, phrases éloignées, détail des contrôles). */
export function analyzeContent(input: ScoreContentInput): ContentAnalysis {
  return defaultScorer.analyze(input);
}
