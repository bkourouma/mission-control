/**
 * Calculs PURS de l'écran Concurrents (F12) : catégories de l'écart de mots-clés et vue d'un domaine.
 * Aucun accès à Prisma ni au client DataForSEO : les données arrivent déjà lues (cache ou appel Labs).
 */
import { normalizeDomain } from "@/lib/dataforseo/domain";
import type { DomainRankOverview, IntersectionItem, RankedKeywordItem } from "@/lib/dataforseo/labs-parse";
import type { DomainBucketStat, DomainIntentStat, DomainKeywordStat, DomainPageStat, DomainViewData, GapData, GapRow } from "./competitors-types";
import {
  KEYWORD_GAP_CATEGORIES,
  KEYWORD_INTENT_LABELS,
  KEYWORD_INTENTS,
  POSITION_BUCKETS,
  type KeywordGapCategory,
  type KeywordIntent,
} from "./rank-types";

/** Nombre de pages et de mots-clés gardés dans la vue d'un domaine. */
export const DOMAIN_VIEW_TOP_PAGES = 20;
export const DOMAIN_VIEW_TOP_KEYWORDS = 50;

/** Une position est valide si c'est un nombre fini strictement positif ; sinon le domaine est « non classé ». */
function validPosition(p: number | null | undefined): number | null {
  return typeof p === "number" && Number.isFinite(p) && p > 0 ? p : null;
}

/** Nombre fini ou null (jamais NaN ni Infinity). */
function finiteOrNull(n: number | null | undefined): number | null {
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

/**
 * Catégories (NON exclusives) d'un mot-clé selon la position du site et celles des concurrents.
 * Une position nulle ou ≤ 0 = non classé. Égalité de rang = ni fort ni faible.
 */
export function categorizeGap(sitePosition: number | null, competitorPositions: Array<number | null>): KeywordGapCategory[] {
  const site = validPosition(sitePosition);
  const ranked = competitorPositions.map(validPosition).filter((p): p is number => p !== null);
  const anyCompetitor = ranked.length > 0;
  // « Tous les concurrents » suppose qu'il y en ait au moins un (pas de vérité à vide).
  const allCompetitors = competitorPositions.length > 0 && ranked.length === competitorPositions.length;

  const out: KeywordGapCategory[] = [];
  if (site !== null && allCompetitors) out.push("shared");
  if (site === null && allCompetitors) out.push("missing");
  if (site !== null && allCompetitors && ranked.every((p) => p < site)) out.push("weak");
  if (site !== null && anyCompetitor && ranked.every((p) => site < p)) out.push("strong");
  if (site === null && anyCompetitor) out.push("untapped");
  if (site !== null && !anyCompetitor) out.push("unique");
  return out;
}

function emptyCounts(): Record<KeywordGapCategory, number> {
  return Object.fromEntries(KEYWORD_GAP_CATEGORIES.map((c) => [c, 0])) as Record<KeywordGapCategory, number>;
}

/** Plus grand d'abord, inconnu en dernier. */
function compareDesc(a: number | null, b: number | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b - a;
}

/**
 * Lignes de l'écart : positions par domaine normalisé, catégories, compteurs par catégorie.
 * Tri par volume décroissant (volume inconnu en dernier) puis mot-clé ; ignore les mots-clés sans aucune position.
 * `returned` = nombre de lignes conservées.
 */
export function buildGapData(items: IntersectionItem[], opts: { site: string; competitors: string[]; limit: number; total: number | null }): GapData {
  const site = normalizeDomain(opts.site);
  const competitors = opts.competitors.map(normalizeDomain);
  const counts = emptyCounts();
  const rows: GapRow[] = [];

  for (const item of items) {
    const byDomain = new Map<string, number | null>();
    for (const [domain, position] of Object.entries(item.positions)) byDomain.set(normalizeDomain(domain), validPosition(position));
    const positions: Record<string, number | null> = {};
    for (const domain of [site, ...competitors]) positions[domain] = byDomain.get(domain) ?? null;
    if (Object.values(positions).every((p) => p === null)) continue;

    const categories = categorizeGap(
      positions[site] ?? null,
      competitors.map((c) => positions[c] ?? null),
    );
    for (const c of categories) counts[c]++;
    rows.push({
      keyword: item.keyword,
      volume: finiteOrNull(item.searchVolume),
      difficulty: finiteOrNull(item.difficulty),
      intent: item.intent,
      cpc: finiteOrNull(item.cpc),
      positions,
      categories,
    });
  }

  rows.sort((a, b) => compareDesc(a.volume, b.volume) || a.keyword.localeCompare(b.keyword, "fr"));
  return { site, competitors, limit: opts.limit, returned: rows.length, total: finiteOrNull(opts.total), counts, rows };
}

/**
 * Vue d'un domaine : répartition des positions (overview), intentions, pages et mots-clés (échantillon ranked_keywords
 * trié par trafic). Toute valeur inconnue vaut null (sauf les compteurs de tranches, à 0) : jamais NaN.
 */
export function buildDomainView(
  overview: DomainRankOverview | null,
  ranked: { total: number; items: RankedKeywordItem[] } | null,
  domain: string,
): DomainViewData {
  const items = ranked?.items ?? [];

  const buckets: DomainBucketStat[] = POSITION_BUCKETS.map((b) => ({
    id: b.id,
    label: b.label,
    count: finiteOrNull(overview?.organic.buckets[b.id]) ?? 0,
  }));

  // Intentions : comptage sur l'échantillon, trafic = somme des etv ; seules les intentions présentes sont listées.
  const analyzed = items.length;
  const perIntent = new Map<KeywordIntent | "unknown", { keywords: number; traffic: number }>();
  for (const it of items) {
    const key = it.intent ?? "unknown";
    const cur = perIntent.get(key) ?? { keywords: 0, traffic: 0 };
    cur.keywords++;
    cur.traffic += finiteOrNull(it.etv) ?? 0;
    perIntent.set(key, cur);
  }
  const intentKeys: Array<KeywordIntent | "unknown"> = [...KEYWORD_INTENTS, "unknown"];
  const intents: DomainIntentStat[] = intentKeys
    .filter((k) => perIntent.has(k))
    .map((k) => {
      const v = perIntent.get(k)!;
      return {
        intent: k,
        label: k === "unknown" ? "Non renseignée" : KEYWORD_INTENT_LABELS[k],
        keywords: v.keywords,
        share: analyzed > 0 ? v.keywords / analyzed : 0,
        traffic: v.traffic,
      };
    })
    .sort((a, b) => b.keywords - a.keywords);

  // Pages : regroupées par URL exacte (les mots-clés sans URL sont ignorés).
  const pages = new Map<string, { keywords: number; traffic: number; best: number | null }>();
  for (const it of items) {
    if (!it.url) continue;
    const cur = pages.get(it.url) ?? { keywords: 0, traffic: 0, best: null };
    cur.keywords++;
    cur.traffic += finiteOrNull(it.etv) ?? 0;
    const p = validPosition(it.position);
    if (p !== null && (cur.best === null || p < cur.best)) cur.best = p;
    pages.set(it.url, cur);
  }
  const topPages: DomainPageStat[] = [...pages.entries()]
    .map(([url, v]) => ({ url, keywords: v.keywords, traffic: v.traffic, bestPosition: v.best }))
    .sort((a, b) => b.traffic - a.traffic || b.keywords - a.keywords || a.url.localeCompare(b.url))
    .slice(0, DOMAIN_VIEW_TOP_PAGES);

  const topKeywords: DomainKeywordStat[] = items
    .map((it) => ({
      keyword: it.keyword,
      position: validPosition(it.position),
      volume: finiteOrNull(it.searchVolume),
      traffic: finiteOrNull(it.etv),
      url: it.url,
      intent: it.intent,
    }))
    .sort((a, b) => compareDesc(a.traffic, b.traffic) || compareDesc(a.volume, b.volume) || a.keyword.localeCompare(b.keyword, "fr"))
    .slice(0, DOMAIN_VIEW_TOP_KEYWORDS);

  return {
    domain: normalizeDomain(domain),
    organicKeywords: finiteOrNull(overview?.organic.count),
    estimatedTraffic: finiteOrNull(overview?.organic.etv),
    trafficValueUsd: finiteOrNull(overview?.organic.estimatedPaidTrafficCost),
    buckets,
    intents,
    analyzedKeywords: analyzed,
    keywordTotal: finiteOrNull(ranked?.total),
    topPages,
    topKeywords,
  };
}
