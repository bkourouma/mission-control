/**
 * Lecture des réponses de recherche d'idées de mots-clés (Labs : keyword_ideas, related_keywords, keyword_suggestions).
 *
 * Forme supposée d'après la documentation DataForSEO, à confirmer au premier appel réel :
 *  - keyword_ideas et keyword_suggestions : `{ total_count, items_count, items: [ { keyword, keyword_info, keyword_properties,
 *    search_intent_info, serp_info } ] }` ;
 *  - related_keywords : `items: [ { keyword_data: { keyword, keyword_info, ... }, depth, related_keywords } ]`.
 *
 * Règles : lecture défensive (une réponse illisible donne zéro idée, jamais d'exception) ; un chiffre inconnu est null,
 * jamais 0 ; mot-clé normalisé ; doublons fusionnés (première occurrence gardée) ; ordre de la réponse conservé.
 */
import { asArray, asRecord, num, pick, str } from "@/lib/dataforseo/util";
import type { IdeasProviderCall, IdeasProviderResult } from "./engine-types";
import {
  KEYWORD_TREND_MONTHS,
  SERP_FEATURES,
  difficultyLevel,
  isKeywordIntent,
  isSerpFeature,
  keywordWordCount,
  normalizeKeyword,
  type KeywordIdea,
  type SerpFeature,
} from "./types";

/** Types d'éléments bruts de la page de résultats -> éléments suivis. Les autres types sont ignorés. */
const FEATURE_BY_TYPE: Record<string, SerpFeature> = {
  video_carousel: "video",
};

function featureOf(type: unknown): SerpFeature | null {
  if (typeof type !== "string") return null;
  if (isSerpFeature(type)) return type;
  return FEATURE_BY_TYPE[type] ?? null;
}

/** Éléments de la page de résultats, sans doublon, dans l'ordre de `SERP_FEATURES`. */
function parseSerpFeatures(serpInfo: Record<string, unknown> | null): SerpFeature[] {
  const found = new Set<SerpFeature>();
  for (const type of asArray(serpInfo?.serp_item_types)) {
    const feature = featureOf(type);
    if (feature) found.add(feature);
  }
  return SERP_FEATURES.filter((f) => found.has(f));
}

/** 12 derniers mois triés du plus ancien au plus récent ; mois sans volume : null. Absente si l'API n'en fournit pas. */
function parseTrend(keywordInfo: Record<string, unknown> | null): (number | null)[] | undefined {
  const months: { key: number; volume: number | null }[] = [];
  for (const raw of asArray(keywordInfo?.monthly_searches)) {
    const rec = asRecord(raw);
    const year = num(rec?.year);
    const month = num(rec?.month);
    if (!rec || year === null || month === null) continue;
    months.push({ key: year * 12 + month, volume: num(rec.search_volume) });
  }
  if (months.length === 0) return undefined;
  months.sort((a, b) => a.key - b.key);
  return months.slice(-KEYWORD_TREND_MONTHS).map((m) => m.volume);
}

/** Une idée à partir d'un bloc `{ keyword, keyword_info, ... }` ; null si le mot-clé manque. */
function parseIdea(block: unknown): KeywordIdea | null {
  const rec = asRecord(block);
  const raw = str(rec?.keyword);
  if (!rec || !raw) return null;
  const keyword = normalizeKeyword(raw);
  if (!keyword) return null;

  const info = asRecord(rec.keyword_info);
  const competition = num(info?.competition);
  const difficulty = num(pick(rec, "keyword_properties", "keyword_difficulty"));
  const intent = str(pick(rec, "search_intent_info", "main_intent"));

  const idea: KeywordIdea = {
    keyword,
    volume: num(info?.search_volume),
    difficulty,
    difficultyLevel: difficultyLevel(difficulty),
    intent: isKeywordIntent(intent) ? intent : null,
    cpc: num(info?.cpc),
    competition: competition !== null && competition >= 0 && competition <= 1 ? competition : null,
    wordCount: keywordWordCount(keyword),
    serpFeatures: parseSerpFeatures(asRecord(rec.serp_info)),
  };
  const trend = parseTrend(info);
  if (trend) idea.trend = trend;
  const parent = str(pick(rec, "keyword_properties", "core_keyword"));
  if (parent) idea.parentTopic = normalizeKeyword(parent);
  return idea;
}

export function parseIdeasResult(call: IdeasProviderCall, result: unknown): IdeasProviderResult {
  const root = asRecord(result);
  if (!root) return { ideas: [], total: 0 };

  const seen = new Set<string>();
  const ideas: KeywordIdea[] = [];
  for (const item of asArray(root.items)) {
    const block = call === "related_keywords" ? asRecord(item)?.keyword_data : item;
    const idea = parseIdea(block);
    if (!idea || seen.has(idea.keyword)) continue;
    seen.add(idea.keyword);
    ideas.push(idea);
  }
  const total = num(root.total_count);
  return { ideas, total: total !== null && total >= 0 ? total : ideas.length };
}
