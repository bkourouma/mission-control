import { isKeywordIntent, type KeywordIntent, type PositionBucketId } from "@/lib/seo/rank-types";
import { normalizeDomain } from "./domain";
import { asArray, asRecord, num, pick, str } from "./util";

/** Lecture défensive des réponses Labs et métriques de mots-clés. */

export interface DomainRankOverview {
  target: string;
  organic: {
    count: number | null;
    /** Trafic estimé (etv). */
    etv: number | null;
    /** Valeur du trafic (coût équivalent en publicité). */
    estimatedPaidTrafficCost: number | null;
    /** Nombre de mots-clés par tranche de positions. */
    buckets: Record<PositionBucketId, number | null>;
  };
  paid: { count: number | null; etv: number | null };
}

function sum(rec: Record<string, unknown> | null, keys: string[]): number | null {
  if (!rec) return null;
  let total = 0;
  let found = false;
  for (const k of keys) {
    const n = num(rec[k]);
    if (n !== null) {
      total += n;
      found = true;
    }
  }
  return found ? total : null;
}

export function parseDomainRankOverview(result: unknown, requestedTarget: string): DomainRankOverview | null {
  const res = asRecord(result);
  if (!res) return null;
  // Absence de données pour ce domaine : items vide ou null -> métriques nulles (pas d'erreur).
  const metrics = asRecord(asRecord(asArray(res.items)[0])?.metrics);
  const organic = asRecord(metrics?.organic);
  const paid = asRecord(metrics?.paid);
  const range = (from: number, to: number) => {
    const keys: string[] = [];
    for (let i = from; i <= to; i += 10) keys.push(`pos_${i}_${i + 9}`);
    return keys;
  };
  return {
    target: str(res.target) ?? requestedTarget,
    organic: {
      count: num(organic?.count),
      etv: num(organic?.etv),
      estimatedPaidTrafficCost: num(organic?.estimated_paid_traffic_cost),
      buckets: {
        top3: sum(organic, ["pos_1", "pos_2_3"]),
        "4-10": num(organic?.pos_4_10),
        "11-20": num(organic?.pos_11_20),
        "21-50": sum(organic, ["pos_21_30", "pos_31_40", "pos_41_50"]),
        "51-100": sum(organic, [...range(51, 91)]),
      },
    },
    paid: { count: num(paid?.count), etv: num(paid?.etv) },
  };
}

export interface KeywordInfo {
  searchVolume: number | null;
  cpc: number | null;
  difficulty: number | null;
  intent: KeywordIntent | null;
  competition: number | null;
}

/** Bloc keyword_data (ranked_keywords, domain_intersection, keyword_overview). */
export function parseKeywordData(keywordData: unknown): (KeywordInfo & { keyword: string }) | null {
  const kd = asRecord(keywordData);
  const keyword = str(kd?.keyword);
  if (!kd || !keyword) return null;
  const intent = str(pick(kd, "search_intent_info", "main_intent"));
  const competition = num(pick(kd, "keyword_info", "competition"));
  return {
    keyword,
    searchVolume: num(pick(kd, "keyword_info", "search_volume")),
    cpc: num(pick(kd, "keyword_info", "cpc")),
    difficulty: num(pick(kd, "keyword_properties", "keyword_difficulty")),
    intent: isKeywordIntent(intent) ? intent : null,
    competition: competition !== null && competition >= 0 && competition <= 1 ? competition : null,
  };
}

export interface RankedKeywordItem {
  keyword: string;
  position: number | null;
  url: string | null;
  searchVolume: number | null;
  cpc: number | null;
  difficulty: number | null;
  intent: KeywordIntent | null;
  etv: number | null;
}

export function parseRankedKeywords(result: unknown): { total: number; items: RankedKeywordItem[] } | null {
  const res = asRecord(result);
  if (!res) return null;
  const items: RankedKeywordItem[] = [];
  for (const raw of asArray(res.items)) {
    const it = asRecord(raw);
    const info = parseKeywordData(it?.keyword_data);
    if (!it || !info) continue;
    const serp = asRecord(pick(it, "ranked_serp_element", "serp_item"));
    items.push({
      keyword: info.keyword,
      position: num(serp?.rank_group) ?? num(pick(it, "ranked_serp_element", "rank_group")),
      url: str(serp?.url) ?? str(pick(it, "ranked_serp_element", "url")),
      searchVolume: info.searchVolume,
      cpc: info.cpc,
      difficulty: info.difficulty,
      intent: info.intent,
      etv: num(serp?.etv),
    });
  }
  return { total: num(res.total_count) ?? items.length, items };
}

export interface IntersectionItem {
  keyword: string;
  searchVolume: number | null;
  difficulty: number | null;
  intent: KeywordIntent | null;
  cpc: number | null;
  /** Clé = domaine normalisé ; null = non classé. */
  positions: Record<string, number | null>;
}

/** Élément de résultat de la n-ième cible (0 = target1) : `first_domain_serp_element` / `second_domain_serp_element` (doc v3). */
const SERP_ELEMENT_KEYS = ["first_domain_serp_element", "second_domain_serp_element"];

/**
 * Réponse de `domain_intersection` (doc v3 : positions dans `first_domain_serp_element` et `second_domain_serp_element`).
 * L'ancienne forme `intersection_result` reste lue par prudence (aucune réponse réelle ne l'a jamais portée).
 */
export function parseDomainIntersection(result: unknown, targets: string[]): { total: number; items: IntersectionItem[] } | null {
  const res = asRecord(result);
  if (!res) return null;
  const items: IntersectionItem[] = [];
  for (const raw of asArray(res.items)) {
    const it = asRecord(raw);
    const info = parseKeywordData(it?.keyword_data);
    if (!it || !info) continue;
    const inter = it.intersection_result;
    const positions: Record<string, number | null> = {};
    targets.forEach((target, i) => {
      const key = SERP_ELEMENT_KEYS[i];
      const element = key ? asRecord(it[key]) : null;
      if (element) {
        positions[normalizeDomain(target)] = num(element.rank_group);
        return;
      }
      const slot = Array.isArray(inter) ? inter[i] : asRecord(inter)?.[String(i + 1)];
      const first = Array.isArray(slot) ? slot[0] : slot;
      positions[normalizeDomain(target)] = num(asRecord(first)?.rank_group);
    });
    items.push({
      keyword: info.keyword,
      searchVolume: info.searchVolume,
      difficulty: info.difficulty,
      intent: info.intent,
      cpc: info.cpc,
      positions,
    });
  }
  return { total: num(res.total_count) ?? items.length, items };
}

export interface KeywordMetricResult {
  query: string;
  volume: number | null;
  difficulty: number | null;
  intent: KeywordIntent | null;
  cpc: number | null;
  competition: number | null;
  /** 12 volumes mensuels au plus, du plus ancien au plus récent. */
  trend: number[];
}

function parseTrend(raw: unknown): number[] {
  const months = asArray(raw)
    .map((m) => asRecord(m))
    .filter((m): m is Record<string, unknown> => m !== null)
    .map((m) => ({ y: num(m.year), mo: num(m.month), v: num(m.search_volume) }))
    .filter((m) => m.y !== null && m.mo !== null);
  months.sort((a, b) => (a.y as number) - (b.y as number) || (a.mo as number) - (b.mo as number));
  return months.slice(-12).map((m) => m.v ?? 0);
}

/** Aligne la réponse sur les mots-clés demandés (même ordre) ; ceux sans donnée ont des champs nuls. */
export function parseKeywordOverview(result: unknown, requested: string[]): KeywordMetricResult[] {
  const byKeyword = new Map<string, KeywordMetricResult>();
  for (const raw of asArray(asRecord(result)?.items)) {
    const it = asRecord(raw);
    const info = parseKeywordData(it);
    if (!it || !info) continue;
    byKeyword.set(info.keyword.toLowerCase(), {
      query: info.keyword,
      volume: info.searchVolume,
      difficulty: info.difficulty,
      intent: info.intent,
      cpc: info.cpc,
      competition: info.competition,
      trend: parseTrend(pick(it, "keyword_info", "monthly_searches")),
    });
  }
  return requested.map(
    (q) =>
      ({ ...(byKeyword.get(q.trim().toLowerCase()) ?? { volume: null, difficulty: null, intent: null, cpc: null, competition: null, trend: [] }), query: q }),
  );
}
