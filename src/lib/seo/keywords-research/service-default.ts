/**
 * Dépendances de production du moteur de recherche de mots-clés : compteur de dépense et cache Prisma, client DataForSEO.
 * Le cache Prisma est unique par processus (les appels en vol sont partagés par cache). Le client est recréé à chaque
 * appel : les identifiants DATAFORSEO_* sont lus à l'exécution ; absents, `client` vaut null (état `not_configured`).
 */
import { DEFAULT_MONTHLY_CAP_USD, loadCredentials, type EnvLike } from "@/lib/dataforseo/config";
import { createPrismaSpendLedger } from "@/lib/dataforseo/spend-prisma";
import { createFetchTransport } from "@/lib/dataforseo/transport";
import { createPrismaKeywordCache } from "./cache";
import type { KeywordCacheStore, KeywordEngine, KeywordEngineDeps } from "./engine-types";
import { createKeywordLabsClient } from "./labs-client";
import { createLabsRunner } from "./labs-runner";
import { createKeywordEngine } from "./service";

let sharedPrismaCache: KeywordCacheStore | null = null;

/** `env` : environnement explicite (tests) ; par défaut `process.env`. */
export function defaultKeywordEngineDeps(env?: EnvLike): KeywordEngineDeps {
  const ledger = createPrismaSpendLedger();
  sharedPrismaCache ??= createPrismaKeywordCache();
  const credentials = loadCredentials(env);
  const client = credentials
    ? createKeywordLabsClient(createLabsRunner({ transport: createFetchTransport(credentials), ledger, monthlyCapUsd: DEFAULT_MONTHLY_CAP_USD }))
    : null;
  return { client, cache: sharedPrismaCache, ledger, now: () => new Date() };
}

export function getKeywordEngine(): KeywordEngine {
  return createKeywordEngine(defaultKeywordEngineDeps());
}
