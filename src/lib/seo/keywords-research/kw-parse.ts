/**
 * Lecture des réponses DataForSEO de la fiche d'un mot-clé : fiche (keyword_overview), 10 premiers résultats naturels
 * (SERP live), trafic estimé des pages (bulk_traffic_estimation) et nombre de mots-clés d'une page (ranked_keywords).
 *
 * Forme supposée d'après la documentation DataForSEO, à confirmer au premier appel réel.
 *
 * Fonctions pures et défensives : jamais d'exception ; un champ absent ou mal typé donne null (jamais 0).
 */
import { resolveOrganicLink } from "@/lib/dataforseo/domain";
import { asArray, asRecord, num, pick, str } from "@/lib/dataforseo/util";
import type { KeywordPlace, PageMetric } from "./engine-types";
import {
  KEYWORD_TREND_MONTHS,
  SERP_FEATURES,
  SERP_OVERVIEW_SIZE,
  difficultyLevel,
  isKeywordIntent,
  isSerpFeature,
  normalizeKeyword,
  type KeywordOverview,
  type SerpFeature,
  type SerpOverviewRow,
} from "./types";

// ─────────────────────────────────────────────────────────────
// Fiche d'un mot-clé
// ─────────────────────────────────────────────────────────────

/** Types d'éléments de la page de résultats qui ne portent pas le nom de la fonctionnalité. */
const SERP_TYPE_ALIASES: Record<string, SerpFeature> = { video_carousel: "video" };

function parseTrend(raw: unknown): (number | null)[] {
  const months: { y: number; m: number; v: number | null }[] = [];
  for (const entry of asArray(raw)) {
    const rec = asRecord(entry);
    const y = num(rec?.year);
    const m = num(rec?.month);
    if (y === null || m === null) continue;
    months.push({ y, m, v: num(rec?.search_volume) });
  }
  months.sort((a, b) => a.y - b.y || a.m - b.m);
  return months.slice(-KEYWORD_TREND_MONTHS).map((month) => month.v);
}

function parseSerpFeatures(raw: unknown): SerpFeature[] {
  const found = new Set<SerpFeature>();
  for (const entry of asArray(raw)) {
    if (typeof entry !== "string") continue;
    const feature = SERP_TYPE_ALIASES[entry] ?? entry;
    if (isSerpFeature(feature)) found.add(feature);
  }
  return SERP_FEATURES.filter((feature) => found.has(feature));
}

/** Fiche d'un mot-clé ; réponse sans item ou illisible : tous les chiffres sont nuls. */
export function parseOverviewResult(result: unknown, keyword: string, place: KeywordPlace, now: Date): KeywordOverview {
  const item = asRecord(asArray(asRecord(result)?.items)[0]);
  const difficulty = num(pick(item, "keyword_properties", "keyword_difficulty"));
  const competition = num(pick(item, "keyword_info", "competition"));
  const intent = pick(item, "search_intent_info", "main_intent");
  const parent = str(pick(item, "keyword_properties", "core_keyword"));
  return {
    query: normalizeKeyword(keyword),
    locationCode: place.locationCode,
    languageCode: place.languageCode,
    volume: num(pick(item, "keyword_info", "search_volume")),
    globalVolume: num(pick(item, "keyword_info", "global_search_volume")),
    trend: parseTrend(pick(item, "keyword_info", "monthly_searches")),
    difficulty,
    difficultyLevel: difficultyLevel(difficulty),
    intent: isKeywordIntent(intent) ? intent : null,
    cpc: num(pick(item, "keyword_info", "cpc")),
    competition: competition !== null && competition >= 0 && competition <= 1 ? competition : null,
    serpFeatures: parseSerpFeatures(pick(item, "serp_info", "serp_item_types")),
    trafficPotential: null,
    parentTopic: parent === null ? null : normalizeKeyword(parent) || null,
    collectedAt: now.toISOString(),
  };
}

// ─────────────────────────────────────────────────────────────
// 10 premiers résultats
// ─────────────────────────────────────────────────────────────

/** Les 10 premiers résultats naturels triés par rang ; trafic et nombre de mots-clés nuls (voir `parsePageMetrics`). */
export function parseSerpTop10(result: unknown): SerpOverviewRow[] {
  const rows: SerpOverviewRow[] = [];
  for (const raw of asArray(asRecord(result)?.items)) {
    const it = asRecord(raw);
    if (!it || it.type !== "organic") continue;
    const position = num(it.rank_group);
    if (position === null) continue;
    const rawUrl = str(it.url);
    const rawTitle = str(it.title);
    const { url, domain } = resolveOrganicLink({
      url: rawUrl,
      domain: str(it.domain),
      breadcrumb: str(it.breadcrumb),
      websiteName: str(it.website_name),
      title: rawTitle,
    });
    rows.push({ position, url: url ?? rawUrl, domain: domain || null, title: rawTitle, estimatedTraffic: null, keywordsCount: null });
  }
  rows.sort((a, b) => a.position - b.position);
  return rows.slice(0, SERP_OVERVIEW_SIZE);
}

// ─────────────────────────────────────────────────────────────
// Trafic estimé des pages
// ─────────────────────────────────────────────────────────────

/** Clé de rapprochement d'une cible : protocole et domaine en minuscules, sans « / » final. */
function targetKey(target: string): string {
  const match = /^([a-z][a-z0-9+.-]*:\/\/)?([^/?#]*)(.*)$/i.exec(target.trim());
  if (!match) return target.trim();
  const rest = (match[3] ?? "").replace(/\/+$/, "");
  return `${(match[1] ?? "").toLowerCase()}${(match[2] ?? "").toLowerCase()}${rest}`;
}

/** Alignée sur `urls` (même ordre, même longueur) ; une page sans donnée a des chiffres nuls. */
export function parsePageMetrics(result: unknown, urls: string[]): PageMetric[] {
  const byTarget = new Map<string, { estimatedTraffic: number | null; keywordsCount: number | null }>();
  for (const raw of asArray(asRecord(result)?.items)) {
    const it = asRecord(raw);
    const target = str(it?.target);
    if (!it || !target) continue;
    const key = targetKey(target);
    if (byTarget.has(key)) continue;
    byTarget.set(key, {
      estimatedTraffic: num(pick(it, "metrics", "organic", "etv")),
      keywordsCount: num(pick(it, "metrics", "organic", "count")),
    });
  }
  return urls.map((url) => {
    const found = byTarget.get(targetKey(url));
    return { url, estimatedTraffic: found?.estimatedTraffic ?? null, keywordsCount: found?.keywordsCount ?? null };
  });
}

// ─────────────────────────────────────────────────────────────
// Nombre de mots-clés d'une page
// ─────────────────────────────────────────────────────────────

export function parseRankedCount(result: unknown): number | null {
  return num(asRecord(result)?.total_count);
}
