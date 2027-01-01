/** Vue « mises en ligne » d'un site, construite à partir des seules lignes stockées. Ne lève jamais. */
import type { SeoReleaseCheckup } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { loadCancelledReleases } from "./detect";
import type { HorizonStatus, ReleaseBaseline, ReleaseCheckupView, ReleaseHorizon, ReleaseHorizonView, ReleaseResult, ReleaseRowView } from "./types";

const entryKey = (e: { keywordId: string; device: string; locationCode: number }) => `${e.keywordId} ${e.device} ${e.locationCode}`;

function horizon(row: SeoReleaseCheckup, days: ReleaseHorizon, result: ReleaseResult | null): ReleaseHorizonView {
  const [status, dueAt, evaluatedAt] =
    days === 7 ? [row.status7, row.due7At, row.evaluated7At] : [row.status28, row.due28At, row.evaluated28At];
  return { days, status: status as HorizonStatus, dueAt: dueAt.toISOString(), evaluatedAt: evaluatedAt?.toISOString() ?? null, gsc: result?.gsc ?? null };
}

function toView(row: SeoReleaseCheckup, tracked: Set<string>, cancelled: boolean): ReleaseCheckupView {
  const baseline = JSON.parse(row.baseline) as ReleaseBaseline;
  const result7 = row.result7 ? (JSON.parse(row.result7) as ReleaseResult) : null;
  const result28 = row.result28 ? (JSON.parse(row.result28) as ReleaseResult) : null;
  const after7 = new Map(result7?.entries.map((e) => [entryKey(e), e.after]));
  const after28 = new Map(result28?.entries.map((e) => [entryKey(e), e.after]));
  const rows: ReleaseRowView[] = baseline.entries.map((e) => ({
    keywordId: e.keywordId,
    query: e.query,
    device: e.device,
    before: e.point,
    after: { 7: after7.get(entryKey(e)) ?? null, 28: after28.get(entryKey(e)) ?? null },
    removed: !tracked.has(e.keywordId),
  }));
  return {
    id: row.id,
    title: row.title,
    repo: row.repo,
    prNumber: row.prNumber,
    prUrl: row.prUrl,
    pages: JSON.parse(row.pages) as string[],
    releasedAt: row.releasedAt.toISOString(),
    horizons: { 7: horizon(row, 7, result7), 28: horizon(row, 28, result28) },
    rows,
    cancelled,
    refreshableKeywordIds: cancelled ? [] : [...new Set(baseline.entries.map((e) => e.keywordId).filter((id) => tracked.has(id)))],
  };
}

export async function loadReleaseCheckups(siteId: string, limit = 10): Promise<ReleaseCheckupView[]> {
  try {
    const rows = await prisma.seoReleaseCheckup.findMany({ where: { siteId }, orderBy: [{ releasedAt: "desc" }, { id: "desc" }], take: limit });
    if (rows.length === 0) return [];
    const keywords = await prisma.seoKeyword.findMany({ where: { seoSiteId: siteId, status: "TRACKED" }, select: { id: true } });
    const tracked = new Set(keywords.map((k) => k.id));
    const cancelled = await loadCancelledReleases(rows);
    return rows.flatMap((row) => {
      // Une ligne illisible ne masque pas les autres.
      try {
        return [toView(row, tracked, cancelled.has(`${row.siteId} ${row.ref}`))];
      } catch (err) {
        console.error(`[mises en ligne] ligne illisible ${row.id}`, err);
        return [];
      }
    });
  } catch (err) {
    console.error("[mises en ligne] lecture impossible", err);
    return [];
  }
}
