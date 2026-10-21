import type { PrismaClient } from "@/generated/prisma/client";
import { KEYWORD_OVERVIEW_MAX_KEYWORDS, estimateLabsCost, estimateSerpTasksCost, roundUsd } from "@/lib/dataforseo/config";
import { DATAFORSEO_MONTHLY_CAP_USD } from "@/lib/seo/rank-types";

/** Coût prévisionnel mensuel du suivi des positions (écran du lot 4). Estimation, pas facturation : le client applique le plafond. */

/** Semaines par mois moyen (spec). */
export const WEEKS_PER_MONTH = 4.33;

export interface MonthlyCostOptions {
  trackedKeywords: number;
  /** Appareils relevés (2 = ordinateur et mobile). */
  devices?: number;
  capUsd?: number;
  /** Compter le rafraîchissement mensuel des métriques (Labs keyword_overview). */
  includeMetrics?: boolean;
}

export interface MonthlyCostEstimate {
  trackedKeywords: number;
  devices: number;
  /** Tâches SERP lancées chaque semaine (mots-clés x appareils). */
  tasksPerWeek: number;
  weeksPerMonth: number;
  positionsUsd: number;
  metricsUsd: number;
  totalUsd: number;
  capUsd: number;
  withinCap: boolean;
  /** Part du plafond consommée, en % arrondi à 2 décimales (peut dépasser 100). */
  percentOfCap: number;
}

function nonNegativeInt(n: number): number {
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
}

/** Coût d'un rafraîchissement complet des métriques : une requête Labs par lot de 700 mots-clés. */
function metricsCost(keywords: number): number {
  let total = 0;
  for (let left = keywords; left > 0; left -= KEYWORD_OVERVIEW_MAX_KEYWORDS) total += estimateLabsCost(Math.min(left, KEYWORD_OVERVIEW_MAX_KEYWORDS));
  return roundUsd(total);
}

export function estimateMonthlyCost(opts: MonthlyCostOptions): MonthlyCostEstimate {
  const trackedKeywords = nonNegativeInt(opts.trackedKeywords);
  const devices = nonNegativeInt(opts.devices ?? 2);
  const capUsd = opts.capUsd ?? DATAFORSEO_MONTHLY_CAP_USD;
  const tasksPerWeek = trackedKeywords * devices;
  const positionsUsd = estimateSerpTasksCost(tasksPerWeek * WEEKS_PER_MONTH);
  const metricsUsd = opts.includeMetrics === false ? 0 : metricsCost(trackedKeywords);
  const totalUsd = roundUsd(positionsUsd + metricsUsd);
  const percentOfCap = capUsd > 0 ? Math.round((totalUsd / capUsd) * 10_000) / 100 : totalUsd > 0 ? 100 : 0;
  return {
    trackedKeywords,
    devices,
    tasksPerWeek,
    weeksPerMonth: WEEKS_PER_MONTH,
    positionsUsd,
    metricsUsd,
    totalUsd,
    capUsd,
    withinCap: totalUsd <= capUsd,
    percentOfCap,
  };
}

export interface SiteCostLine {
  siteId: string;
  name: string;
  trackedKeywords: number;
  totalUsd: number;
}

export interface SitesMonthlyCostEstimate extends MonthlyCostEstimate {
  perSite: SiteCostLine[];
}

export interface SitesMonthlyCostOptions extends Omit<MonthlyCostOptions, "trackedKeywords"> {
  /** Limite la ventilation `perSite` à ce site ; le total reste celui de tous les sites (le plafond est global). */
  siteId?: string;
  prisma?: PrismaClient;
}

/**
 * Estimation depuis la base : mots-clés TRACKED des sites non archivés. Hypothèse prudente : les métriques sont estimées
 * sans dédoublonner les requêtes partagées entre sites (légère surestimation).
 */
export async function estimateSitesMonthlyCost(opts: SitesMonthlyCostOptions = {}): Promise<SitesMonthlyCostEstimate> {
  const prisma = opts.prisma ?? ((await import("@/lib/db")).prisma as unknown as PrismaClient);
  const groups = await prisma.seoKeyword.groupBy({
    by: ["seoSiteId"],
    where: { status: "TRACKED", seoSiteId: { not: null }, seoSite: { archivedAt: null } },
    _count: { _all: true },
  });
  const counts = groups.flatMap((g) => (g.seoSiteId ? [{ siteId: g.seoSiteId, count: g._count._all }] : []));
  const total = counts.reduce((s, c) => s + c.count, 0);
  const shown = opts.siteId ? counts.filter((c) => c.siteId === opts.siteId) : counts;
  const sites = shown.length
    ? await prisma.site.findMany({ where: { id: { in: shown.map((c) => c.siteId) } }, select: { id: true, name: true } })
    : [];
  const names = new Map(sites.map((s) => [s.id, s.name]));
  const common = { devices: opts.devices, capUsd: opts.capUsd, includeMetrics: opts.includeMetrics };
  const perSite = shown
    .map((c) => ({
      siteId: c.siteId,
      name: names.get(c.siteId) ?? c.siteId,
      trackedKeywords: c.count,
      totalUsd: estimateMonthlyCost({ trackedKeywords: c.count, ...common }).totalUsd,
    }))
    .sort((a, b) => b.totalUsd - a.totalUsd || a.name.localeCompare(b.name, "fr"));
  return { ...estimateMonthlyCost({ trackedKeywords: total, ...common }), perSite };
}
