import { roundUsd } from "./config";
import { monthKey, type SpendEntry, type SpendLedger } from "./spend";

/**
 * Compteur de dépense DataForSEO adossé au modèle Prisma `DataForSeoSpend`.
 * Interface structurelle minimale (PrismaLike) : ne dépend pas du client généré, donc testable avec un faux.
 */
export interface PrismaLike {
  dataForSeoSpend: {
    aggregate(args: { where: { month: string }; _sum: { costUsd: true } }): Promise<{ _sum: { costUsd: number | null } }>;
    create(args: {
      data: { month: string; createdAt: Date; service: string; costUsd: number; taskId: string | null };
    }): Promise<unknown>;
  };
}

/** Sans argument : client Prisma partagé du dashboard (importé à la première utilisation seulement). */
export function createPrismaSpendLedger(prisma?: PrismaLike): SpendLedger {
  let client = prisma;
  async function db(): Promise<PrismaLike> {
    if (!client) client = (await import("@/lib/db")).prisma as unknown as PrismaLike;
    return client;
  }
  return {
    async monthSpentUsd(month) {
      const res = await (await db()).dataForSeoSpend.aggregate({ where: { month }, _sum: { costUsd: true } });
      return roundUsd(res._sum.costUsd ?? 0);
    },
    async record(entry: SpendEntry) {
      const at = entry.at ?? new Date();
      await (await db()).dataForSeoSpend.create({
        data: { month: monthKey(at), createdAt: at, service: entry.service, costUsd: entry.costUsd, taskId: entry.taskId ?? null },
      });
    },
  };
}
