import type { PrismaClient } from "@/generated/prisma/client";
import type { EnvLike } from "@/lib/dataforseo/config";
import { getCollectionStatus, type CollectionStatus } from "@/lib/seo/rank-collect";
import { estimateSitesMonthlyCost, type SitesMonthlyCostEstimate } from "@/lib/seo/rank-cost";
import { alertLevel, buildBreakdown, percentUsed, PENDING_SERVICE_NAME, type SpendSummary } from "@/lib/seo/spend-summary-core";

export * from "@/lib/seo/spend-summary-core";

export interface LoadSpendSummaryOptions {
  /** Site dont on veut la part du coût prévisionnel et l'état de collecte ; sans lui, état de tous les sites. */
  siteId?: string;
  /** Ajoute la ventilation du mois par service (marqueurs `serp_pending` exclus). */
  includeBreakdown?: boolean;
  /** État de collecte et estimation déjà lus par l'appelant (évite de relire la base) ; doivent concerner le même `siteId`. */
  status?: CollectionStatus;
  estimate?: SitesMonthlyCostEstimate;
  env?: EnvLike;
  now?: Date;
  prisma?: PrismaClient;
}

/**
 * Résumé du compteur de dépense DataForSEO : dépense du mois, plafond, coût prévisionnel, état de la collecte et, si demandé,
 * ventilation par service. Lecture seule, aucun appel réseau ; n'expose jamais la valeur des identifiants.
 */
export async function loadSpendSummary(opts: LoadSpendSummaryOptions = {}): Promise<SpendSummary> {
  const prisma = opts.prisma ?? ((await import("@/lib/db")).prisma as unknown as PrismaClient);
  const { siteId, env, now } = opts;
  const [status, estimate] = await Promise.all([
    opts.status ?? getCollectionStatus({ siteId, env, now, prisma }),
    opts.estimate ?? estimateSitesMonthlyCost({ siteId, prisma }),
  ]);
  const { spend } = status;

  let breakdown: SpendSummary["breakdown"] = null;
  if (opts.includeBreakdown) {
    const groups = await prisma.dataForSeoSpend.groupBy({
      by: ["service"],
      where: { month: spend.month, service: { not: PENDING_SERVICE_NAME } },
      _sum: { costUsd: true },
      _count: { _all: true },
    });
    breakdown = buildBreakdown(groups.map((g) => ({ service: g.service, costUsd: g._sum.costUsd ?? 0, count: g._count._all })));
  }

  const siteLine = siteId ? estimate.perSite.find((l) => l.siteId === siteId) : undefined;
  return {
    month: spend.month,
    spentUsd: spend.spentUsd,
    capUsd: spend.capUsd,
    remainingUsd: spend.remainingUsd,
    percentUsed: percentUsed(spend.spentUsd, spend.capUsd),
    alertLevel: alertLevel(spend.spentUsd, spend.capUsd),
    configured: status.configured,
    forecast: {
      totalUsd: estimate.totalUsd,
      siteUsd: siteId ? (siteLine?.totalUsd ?? 0) : null,
      trackedKeywords: estimate.trackedKeywords,
      siteTrackedKeywords: siteId ? (siteLine?.trackedKeywords ?? 0) : null,
      devices: estimate.devices,
      percentOfCap: estimate.percentOfCap,
      withinCap: estimate.withinCap,
    },
    collection: {
      state: status.state,
      message: status.message,
      lastCheckedAt: status.lastCheckedAt,
      expected: status.expected,
      collected: status.collected,
      pending: status.pending,
    },
    breakdown,
  };
}
