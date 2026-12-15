import type { PrismaClient } from "@/generated/prisma/client";
import { getSpendStatus } from "@/lib/dataforseo/spend";
import { createPrismaSpendLedger, type PrismaLike } from "@/lib/dataforseo/spend-prisma";
import { estimateMonthlyCost, type AddCostBudget, type MonthlyCostOptions, type MonthlyCostEstimate } from "@/lib/seo/rank-cost-core";

/** Coût prévisionnel mensuel du suivi des positions (écran de suivi). Estimation, pas facturation : le client applique le plafond. */
/** Les calculs PURS sont dans `rank-cost-core.ts` (réexportés ici) ; ce fichier lit la base. */
export { estimateAddCost, estimateMonthlyCost, estimerDevisReleve, WEEKS_PER_MONTH } from "@/lib/seo/rank-cost-core";
export type { BudgetDevisReleve, DevisReleve, AddCostBudget, AddCostEstimate, MonthlyCostEstimate, MonthlyCostOptions } from "@/lib/seo/rank-cost-core";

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

async function defaultPrisma(): Promise<PrismaClient> {
  return (await import("@/lib/db")).prisma as unknown as PrismaClient;
}

/**
 * Budget à annoncer avant un ajout de mots-clés : dépense du mois (même compteur que le client DataForSEO et que
 * « Relever maintenant »), identifiants configurés ou non, et mots-clés suivis de tous les sites non archivés (le plafond
 * est global). Lecture seule, aucun appel DataForSEO.
 */
export async function loadAddCostBudget(opts: { prisma?: PrismaClient; capUsd?: number; now?: Date } = {}): Promise<AddCostBudget> {
  const prisma = opts.prisma ?? (await defaultPrisma());
  const [spend, trackedAllSites] = await Promise.all([
    getSpendStatus({ ledger: createPrismaSpendLedger(prisma as unknown as PrismaLike), capUsd: opts.capUsd, now: opts.now ? () => opts.now! : undefined }),
    prisma.seoKeyword.count({ where: { status: "TRACKED", seoSiteId: { not: null }, seoSite: { archivedAt: null } } }),
  ]);
  return {
    configured: spend.configured,
    capUsd: spend.capUsd,
    spentUsd: spend.spentUsd,
    remainingUsd: spend.remainingUsd,
    paused: spend.paused,
    trackedAllSites,
  };
}
