/**
 * Chargement des agrégats des « Points d'attention » depuis la base (Prisma). Uniquement des agrégats SQL (groupBy,
 * sommes) et des lectures bornées : jamais de ligne à ligne sur une grande table. Aucun appel payant, aucun accès Internet.
 */
import { prisma } from "@/lib/db";
import { loadRankData } from "@/lib/seo/alerts/rank-data";
import { measureCheck } from "@/lib/seo/rank-measure";
import type { DateRange } from "@/lib/seo/types";
import { WINDOW_DAYS, type InsightWindows } from "./windows";
import {
  EXIT_MIN_PREVIOUS_IMPRESSIONS,
  EXIT_TOP,
  isBrandQuery,
  resolveBrandTerms,
  TOP_NO_CLICK_MAX_POSITION,
  TOP_NO_CLICK_MIN_IMPRESSIONS,
} from "./rules";
import type { AuditInput, BrandClicksInput, GscTotals, KeywordExit, PageExit, PageSample } from "./types";

/** Requêtes lues par période pour la marque (les plus visibles d'abord). */
export const BRAND_SCAN_LIMIT = 20_000;
/** Pages lues par règle. */
export const PAGE_SCAN_LIMIT = 1_000;
const CHUNK = 500;

const inRange = (r: DateRange) => ({ gte: r.from, lte: r.to });

export async function loadBrand(siteId: string, brandTermsJson: string | null, siteName: string, w: InsightWindows): Promise<BrandClicksInput> {
  const terms = resolveBrandTerms(brandTermsJson, siteName);
  const sum = async (range: DateRange) => {
    const rows = await prisma.gscQueryDay.groupBy({
      by: ["query"],
      where: { siteId, date: inRange(range) },
      _sum: { clicks: true },
      orderBy: { _sum: { impressions: "desc" } },
      take: BRAND_SCAN_LIMIT,
    });
    return rows.filter((r) => isBrandQuery(r.query, terms)).reduce((s, r) => s + (r._sum.clicks ?? 0), 0);
  };
  const [clicksCurrent, clicksPrevious] = await Promise.all([sum(w.current), sum(w.previous)]);
  return { clicksCurrent, clicksPrevious };
}

export async function loadTopNoClick(siteId: string, w: InsightWindows): Promise<PageSample[]> {
  const rows = await prisma.gscPageDay.groupBy({
    by: ["page"],
    where: { siteId, date: inRange(w.current) },
    _sum: { clicks: true, impressions: true, positionSum: true },
    having: { clicks: { _sum: { equals: 0 } }, impressions: { _sum: { gte: TOP_NO_CLICK_MIN_IMPRESSIONS } } },
    orderBy: { _sum: { impressions: "desc" } },
    take: PAGE_SCAN_LIMIT,
  });
  return rows
    .map((r) => {
      const impressions = r._sum.impressions ?? 0;
      return { page: r.page, clicks: r._sum.clicks ?? 0, impressions, position: impressions > 0 ? (r._sum.positionSum ?? 0) / impressions : 0 };
    })
    .filter((p) => p.position > 0 && p.position <= TOP_NO_CLICK_MAX_POSITION);
}

/** Totaux du site entier par période, depuis les agrégats journaliers « tous appareils » (au plus 56 lignes). */
export async function loadSiteTotals(siteId: string, w: InsightWindows): Promise<{ current: GscTotals; previous: GscTotals }> {
  const rows = await prisma.gscDay.findMany({
    where: { siteId, device: "ALL", date: { gte: w.previous.from, lte: w.current.to } },
    select: { date: true, clicks: true, impressions: true, position: true },
    take: 2 * WINDOW_DAYS + 7,
  });
  const empty = (): GscTotals => ({ clicks: 0, impressions: 0, positionSum: 0 });
  const current = empty();
  const previous = empty();
  for (const r of rows) {
    const t = r.date >= w.current.from ? current : r.date <= w.previous.to ? previous : null;
    if (!t) continue;
    t.clicks += r.clicks;
    t.impressions += r.impressions;
    t.positionSum += r.position * r.impressions;
  }
  return { current, previous };
}

export async function loadPageExits(siteId: string, w: InsightWindows): Promise<PageExit[]> {
  const before = await prisma.gscPageDay.groupBy({
    by: ["page"],
    where: { siteId, date: inRange(w.previous) },
    _sum: { impressions: true, positionSum: true },
    having: { impressions: { _sum: { gte: EXIT_MIN_PREVIOUS_IMPRESSIONS } } },
    orderBy: { _sum: { impressions: "desc" } },
    take: PAGE_SCAN_LIMIT,
  });
  const top = before
    .map((r) => ({ page: r.page, impressions: r._sum.impressions ?? 0, position: (r._sum.positionSum ?? 0) / Math.max(1, r._sum.impressions ?? 0) }))
    .filter((p) => p.position > 0 && p.position <= EXIT_TOP);
  const out: PageExit[] = [];
  for (let i = 0; i < top.length; i += CHUNK) {
    const slice = top.slice(i, i + CHUNK);
    const now = await prisma.gscPageDay.groupBy({
      by: ["page"],
      where: { siteId, date: inRange(w.current), page: { in: slice.map((p) => p.page) } },
      _sum: { impressions: true, positionSum: true },
    });
    const byPage = new Map(now.map((r) => [r.page, r._sum]));
    for (const p of slice) {
      const s = byPage.get(p.page);
      const impressions = s?.impressions ?? 0;
      if (impressions <= 0) continue; // plus aucune donnée : disparition, pas une sortie mesurée du top 10
      out.push({ page: p.page, previousPosition: p.position, position: (s?.positionSum ?? 0) / impressions, previousImpressions: p.impressions });
    }
  }
  return out;
}

/** Mots-clés suivis qui étaient dans le top 10 au relevé précédent et n'y sont plus au dernier relevé. */
export async function loadKeywordExits(siteId: string): Promise<KeywordExit[]> {
  const data = await loadRankData(siteId, { priorityTag: "", withCompetitors: false });
  const seen = new Set<string>();
  const out: KeywordExit[] = [];
  for (const p of data.pairs) {
    if (p.previousPosition === null || p.previousPosition > EXIT_TOP) continue;
    if (p.position !== null && p.position <= EXIT_TOP) continue;
    // Absence non établie (page de résultats tronquée, relevé douteux) : ce n'est pas une sortie du classement.
    if (measureCheck(p) === "unknown") continue;
    if (seen.has(p.query)) continue;
    seen.add(p.query);
    out.push({ query: p.query, previousPosition: p.previousPosition, position: p.position, device: p.device });
  }
  return out;
}

export async function loadAudit(siteId: string): Promise<AuditInput | null> {
  const a = await prisma.siteAudit.findFirst({
    where: { siteId, status: "SUCCESS" },
    orderBy: { finishedAt: "desc" },
    select: { finishedAt: true, healthScore: true, optimizationScore: true, warningCount: true, errorCount: true },
  });
  if (!a) return null;
  return {
    healthScore: a.healthScore,
    optimizationScore: a.optimizationScore,
    warningCount: a.warningCount,
    errorCount: a.errorCount,
    finishedOn: a.finishedAt ? a.finishedAt.toISOString().slice(0, 10) : null,
  };
}
