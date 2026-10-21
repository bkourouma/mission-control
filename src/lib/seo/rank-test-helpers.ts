/** Aides des tests des calculs de positions : fabrique de jeux de données en mémoire (aucun accès à la base). */
import { resolvePeriod } from "@/lib/seo/period";
import type { RankDataset, RankKeyword, RankKeywordMetric, RankPoint } from "@/lib/seo/rank-metrics-types";
import type { FeatureHolders, RankCheck, SerpFeature } from "@/lib/seo/rank-types";
import type { PeriodKey } from "@/lib/seo/types";

export interface TestKeyword {
  id: string;
  /** Défaut : l'identifiant. */
  query?: string;
  volume?: number | null;
  target?: string | null;
  tags?: string[];
}

/** Un relevé : [mot-clé, semaine (lundi), position, url?, éléments?, éléments occupés?, occupants?]. */
export type TestPoint = [keywordId: string, week: string, position: number | null, url?: string | null, features?: SerpFeature[], own?: SerpFeature[], holders?: FeatureHolders];

export function makeDataset(options: {
  keywords: TestKeyword[];
  points: TestPoint[];
  today?: string;
  period?: PeriodKey;
  compare?: boolean;
  competitors?: { domain: string; name: string | null }[];
}): RankDataset {
  const period = resolvePeriod({ key: options.period ?? "28d", compare: options.compare ?? true, today: options.today ?? "2026-10-21" });
  const keywords: RankKeyword[] = options.keywords.map((k) => ({
    id: k.id,
    query: k.query ?? k.id,
    tags: k.tags ?? [],
    targetPage: k.target ?? null,
    locationCode: 2384,
    languageCode: "fr",
    source: "manual",
  }));
  const metrics: Record<string, RankKeywordMetric> = {};
  for (const k of options.keywords) {
    if (k.volume !== undefined) metrics[k.id] = { volume: k.volume, difficulty: null, intent: null, cpc: null };
  }
  const points: RankPoint[] = options.points
    .map(([keywordId, weekStart, position, url, features, own, holders]) => ({
      keywordId,
      weekStart,
      position,
      url: url === undefined ? (position === null ? null : "https://exemple.com/") : url,
      features: features ?? [],
      ownFeatures: own ?? [],
      featureHolders: holders ?? {},
    }))
    .sort((a, b) => (a.weekStart < b.weekStart ? -1 : a.weekStart > b.weekStart ? 1 : 0));
  const weeks = [...new Set(points.map((p) => p.weekStart))].sort();
  return {
    site: { id: "s1", name: "Site", domain: "exemple.com", country: "ci", language: "fr", archived: false, competitors: options.competitors ?? [] },
    settings: { device: "mobile", locationCode: 2384, period, tags: [] },
    keywords,
    points,
    metrics,
    weeks,
    latestWeek: weeks.length > 0 ? weeks[weeks.length - 1] : null,
  };
}

/** Un relevé complet (RankCheck) pour les tests des occupants : `featureHolders` vaut `{}` par défaut (= relevé ancien si `features` n'est pas vide). */
export function makeRankCheck(overrides: Partial<RankCheck> = {}): RankCheck {
  return {
    id: 1,
    siteId: "s1",
    keywordId: "k1",
    device: "mobile",
    locationCode: 2384,
    languageCode: "fr",
    weekStart: "2026-10-19",
    checkedAt: new Date("2026-10-21T10:00:00Z"),
    position: null,
    url: null,
    features: [],
    ownFeatures: [],
    featureHolders: {},
    results: [],
    source: "dataforseo",
    taskId: null,
    ...overrides,
  };
}
