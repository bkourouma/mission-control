import type { PrismaClient } from "@/generated/prisma/client";
import { hostMatchesDomain, normalizeDomain } from "@/lib/dataforseo/domain";
import { weekStartOf, type IsoDay, type RankResult } from "@/lib/seo/rank-types";

/**
 * Rétention des relevés de positions : `SeoRankCheck.results` (top 100, environ 3 Ko par relevé) est le plus gros champ.
 * Le top 100 complet est gardé pour les 2 dernières semaines (courante et précédente) ; au-delà, `results` est réduit,
 * par UPDATE, au top 20 PLUS les entrées des domaines des concurrents suivis du site (quel que soit leur rang).
 * Aucune ligne n'est jamais supprimée : position, url, features, ownFeatures, featureHolders, taskId... restent intacts
 * (`featureHolders`, petit, est volontairement conservé tel quel : l'UPDATE ne réécrit que `results`).
 */

/** Rang maximal conservé pour tous les domaines dans un relevé ancien. */
export const RETAINED_TOP_RANK = 20;

/** Nombre de lignes lues et réécrites par lot. */
export const DEFAULT_PRUNE_BATCH_SIZE = 500;

const DAY_MS = 86_400_000;

/** Les relevés dont `weekStart` est STRICTEMENT inférieur à cette date sont « anciens » : lundi de la semaine précédente. */
export function retentionCutoffWeek(now: Date): IsoDay {
  const monday = new Date(`${weekStartOf(now)}T00:00:00Z`);
  return new Date(monday.getTime() - 7 * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Réduit un top 100 au top 20 plus les entrées des concurrents (ou de leurs sous-domaines). Pure, ordre conservé,
 * idempotente. Les entrées mal formées sont écartées.
 */
export function reduceRankResults(results: readonly RankResult[], competitorDomains: readonly string[]): RankResult[] {
  const competitors = [...new Set(competitorDomains.map(normalizeDomain).filter(Boolean))];
  return results.filter((entry) => {
    if (!Array.isArray(entry)) return false;
    const [rank, domain] = entry;
    if (typeof rank !== "number" || !Number.isFinite(rank) || typeof domain !== "string") return false;
    if (rank <= RETAINED_TOP_RANK) return true;
    return competitors.some((c) => hostMatchesDomain(domain, c));
  });
}

export interface PruneRankResultsOptions {
  now: Date;
  batchSize?: number;
  /** Nombre maximal de lots traités (illimité par défaut). */
  maxBatches?: number;
  prisma?: PrismaClient;
}

export interface PruneRankResultsReport {
  /** Lignes examinées. */
  scanned: number;
  /** Lignes dont `results` a été réécrit. */
  updated: number;
}

interface CandidateRow {
  id: number | bigint;
  /** null = relevé orphelin (site supprimé) : réduit au top 20 seulement, ses concurrents ne sont plus connus. */
  siteId: string | null;
  results: string;
}

/** Courte pause : better-sqlite3 est synchrone, on rend la main à la boucle d'événements entre deux lots. */
const yieldToEventLoop = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

export async function pruneRankResults(options: PruneRankResultsOptions): Promise<PruneRankResultsReport> {
  const batchSize = Math.max(1, Math.floor(options.batchSize ?? DEFAULT_PRUNE_BATCH_SIZE));
  const maxBatches = options.maxBatches ?? Number.POSITIVE_INFINITY;
  const prisma = options.prisma ?? ((await import("@/lib/db")).prisma as unknown as PrismaClient);
  const cutoff = retentionCutoffWeek(options.now);

  // Concurrents lus une seule fois par site pendant l'appel.
  const competitorsBySite = new Map<string, string[]>();
  async function loadCompetitors(siteIds: string[]): Promise<void> {
    const missing = [...new Set(siteIds)].filter((id) => !competitorsBySite.has(id));
    if (missing.length === 0) return;
    for (const id of missing) competitorsBySite.set(id, []);
    const rows = await prisma.siteCompetitor.findMany({ where: { siteId: { in: missing } }, select: { siteId: true, domain: true } });
    for (const r of rows) competitorsBySite.get(r.siteId)?.push(r.domain);
  }

  let scanned = 0;
  let updated = 0;
  let lastId = 0;
  for (let batch = 0; batch < maxBatches; batch++) {
    // json_valid d'abord : un JSON invalide ferait échouer json_array_length ; une telle ligne est simplement ignorée.
    const rows = await prisma.$queryRaw<CandidateRow[]>`
      SELECT id, siteId, results FROM SeoRankCheck
      WHERE id > ${lastId} AND weekStart < ${cutoff}
        AND CASE WHEN json_valid(results) THEN json_array_length(results) ELSE 0 END > ${RETAINED_TOP_RANK}
      ORDER BY id LIMIT ${batchSize}`;
    if (rows.length === 0) break;
    lastId = Number(rows[rows.length - 1]!.id);
    scanned += rows.length;
    await loadCompetitors(rows.flatMap((r) => (r.siteId ? [r.siteId] : [])));

    const writes: Array<{ id: number; results: string }> = [];
    for (const row of rows) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(row.results);
      } catch {
        continue;
      }
      if (!Array.isArray(parsed)) continue;
      const reduced = reduceRankResults(parsed as RankResult[], (row.siteId ? competitorsBySite.get(row.siteId) : undefined) ?? []);
      if (reduced.length === parsed.length) continue;
      writes.push({ id: Number(row.id), results: JSON.stringify(reduced) });
    }
    if (writes.length > 0) {
      await prisma.$transaction(writes.map((w) => prisma.seoRankCheck.update({ where: { id: w.id }, data: { results: w.results } })));
      updated += writes.length;
    }
    if (rows.length < batchSize) break;
    await yieldToEventLoop();
  }
  return { scanned, updated };
}
