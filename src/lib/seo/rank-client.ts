import { tryCreateDataForSeoClient, type DataForSeoClient } from "@/lib/dataforseo/client";
import { createPrismaSpendLedger } from "@/lib/dataforseo/spend-prisma";

/**
 * Client DataForSEO du dashboard pour les relevés de positions ; null sans identifiants (DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD) :
 * alors rien n'est appelé. Module séparé pour pouvoir être remplacé (vi.mock) dans les tests de route.
 */
export function getRankClient(): DataForSeoClient | null {
  return tryCreateDataForSeoClient({ ledger: createPrismaSpendLedger() });
}
