import type { PrismaClient } from "@/generated/prisma/client";
import {
  DataForSeoApiError,
  DataForSeoCapReachedError,
  KEYWORD_OVERVIEW_MAX_KEYWORDS,
  createPrismaSpendLedger,
  getSpendStatus,
  type DataForSeoClient,
  type KeywordMetricResult,
  type PrismaLike,
} from "@/lib/dataforseo";
import { resolveKeywordPlace } from "@/lib/seo/rank-place";

/**
 * Rafraîchissement des métriques de mots-clés (volume, difficulté, intention, CPC, densité, tendance) via Labs
 * keyword_overview, en cache par (requête, lieu, langue) dans SeoKeywordMetric. Chaque métrique est rafraîchie au plus une
 * fois par mois ; chaque lot de 700 est enregistré immédiatement après son appel, pour ne rien perdre si le plafond ou une
 * panne interrompt la suite.
 */

/** Une métrique plus vieille que ce nombre de jours est à rafraîchir. */
export const METRIC_REFRESH_DAYS = 30;

export interface RefreshKeywordMetricsOptions {
  client: DataForSeoClient | null;
  now?: Date;
  /** Nombre maximal d'appels Labs (un par lot de 700). */
  maxBatches?: number;
  prisma?: PrismaClient;
}

export interface RefreshKeywordMetricsReport {
  state: "not_configured" | "paused" | "ok";
  /** Requêtes (query, lieu, langue) à rafraîchir au départ. */
  due: number;
  /** Requêtes effectivement demandées à DataForSEO. */
  requested: number;
  /** Lignes SeoKeywordMetric écrites. */
  updated: number;
  /** Appels Labs effectués. */
  batches: number;
  capReached: boolean;
  error?: string;
}

interface DueItem {
  query: string;
  locationCode: number;
  languageCode: string;
  /** null = jamais collectée. */
  collectedAt: number | null;
}

interface Batch {
  locationCode: number;
  languageCode: string;
  items: DueItem[];
}

const DAY_MS = 86_400_000;
const keyOf = (query: string, locationCode: number, languageCode: string) => `${query}|${locationCode}|${languageCode}`;

async function findDueItems(prisma: PrismaClient, now: Date): Promise<DueItem[]> {
  const keywords = await prisma.seoKeyword.findMany({
    where: { status: "TRACKED", seoSiteId: { not: null }, seoSite: { archivedAt: null } },
    select: { query: true, locationCode: true, languageCode: true, seoSite: { select: { country: true, language: true } } },
  });
  const wanted = new Map<string, DueItem>();
  for (const k of keywords) {
    if (!k.seoSite) continue;
    const query = k.query.trim().toLowerCase();
    if (!query) continue;
    const place = resolveKeywordPlace(k, k.seoSite);
    if (!place) continue;
    const key = keyOf(query, place.locationCode, place.languageCode);
    if (!wanted.has(key)) wanted.set(key, { query, ...place, collectedAt: null });
  }
  if (wanted.size === 0) return [];

  const queries = [...new Set([...wanted.values()].map((w) => w.query))];
  for (let i = 0; i < queries.length; i += 500) {
    const rows = await prisma.seoKeywordMetric.findMany({
      where: { query: { in: queries.slice(i, i + 500) } },
      select: { query: true, locationCode: true, languageCode: true, collectedAt: true },
    });
    for (const r of rows) {
      const item = wanted.get(keyOf(r.query, r.locationCode, r.languageCode));
      if (item) item.collectedAt = r.collectedAt.getTime();
    }
  }
  const threshold = now.getTime() - METRIC_REFRESH_DAYS * DAY_MS;
  return [...wanted.values()].filter((w) => w.collectedAt === null || w.collectedAt < threshold);
}

/** Jamais vues d'abord, puis les plus anciennes ; regroupées par (lieu, langue) dans l'ordre de première apparition. */
function groupAndBatch(due: DueItem[]): Batch[] {
  const sorted = [...due].sort((a, b) => (a.collectedAt ?? -Infinity) - (b.collectedAt ?? -Infinity));
  const groups = new Map<string, Batch>();
  for (const item of sorted) {
    const gk = `${item.locationCode}|${item.languageCode}`;
    let g = groups.get(gk);
    if (!g) groups.set(gk, (g = { locationCode: item.locationCode, languageCode: item.languageCode, items: [] }));
    g.items.push(item);
  }
  const batches: Batch[] = [];
  for (const g of groups.values()) {
    for (let i = 0; i < g.items.length; i += KEYWORD_OVERVIEW_MAX_KEYWORDS) {
      batches.push({ locationCode: g.locationCode, languageCode: g.languageCode, items: g.items.slice(i, i + KEYWORD_OVERVIEW_MAX_KEYWORDS) });
    }
  }
  return batches;
}

const intOrNull = (n: number | null): number | null => (n === null || !Number.isFinite(n) ? null : Math.round(n));

export async function refreshKeywordMetrics(options: RefreshKeywordMetricsOptions): Promise<RefreshKeywordMetricsReport> {
  const now = options.now ?? new Date();
  const prisma = options.prisma ?? ((await import("@/lib/db")).prisma as unknown as PrismaClient);
  const report: RefreshKeywordMetricsReport = { state: "ok", due: 0, requested: 0, updated: 0, batches: 0, capReached: false };

  const due = await findDueItems(prisma, now);
  report.due = due.length;

  if (!options.client) return { ...report, state: "not_configured" };
  const status = await getSpendStatus({ ledger: createPrismaSpendLedger(prisma as unknown as PrismaLike), now: () => now });
  if (status.paused) return { ...report, state: "paused" };

  const maxBatches = options.maxBatches ?? Number.POSITIVE_INFINITY;
  for (const batch of groupAndBatch(due)) {
    if (report.batches >= maxBatches) break;
    const queries = batch.items.map((i) => i.query);
    let results: KeywordMetricResult[];
    try {
      results = await options.client.keywords.overview({ keywords: queries, locationCode: batch.locationCode, languageCode: batch.languageCode });
    } catch (e) {
      if (e instanceof DataForSeoCapReachedError) {
        report.capReached = true;
        return report;
      }
      if (e instanceof DataForSeoApiError) {
        report.error = e.message;
        return report;
      }
      throw e;
    }
    report.batches++;
    report.requested += queries.length;
    const byQuery = new Map(results.map((r) => [r.query.trim().toLowerCase(), r]));
    await prisma.$transaction(
      queries.map((query) => {
        const r = byQuery.get(query);
        const data = {
          volume: intOrNull(r?.volume ?? null),
          difficulty: intOrNull(r?.difficulty ?? null),
          intent: r?.intent ?? null,
          cpc: r?.cpc ?? null,
          competition: r?.competition ?? null,
          trend: JSON.stringify(r?.trend ?? []),
          collectedAt: now,
        };
        return prisma.seoKeywordMetric.upsert({
          where: { query_locationCode_languageCode: { query, locationCode: batch.locationCode, languageCode: batch.languageCode } },
          create: { query, locationCode: batch.locationCode, languageCode: batch.languageCode, ...data },
          update: data,
        });
      }),
    );
    report.updated += queries.length;
  }
  return report;
}
