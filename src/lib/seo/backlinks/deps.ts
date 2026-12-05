/**
 * Dépendances du service Backlinks. Tout est injectable : les tests passent un faux client, un cache et un compteur
 * de dépense en mémoire, et un client Prisma sur une base temporaire.
 */
import {
  createBacklinksIntersectionClient,
  type BacklinksIntersectionClient,
} from "@/lib/dataforseo/backlinks-intersection";
import type { BacklinksClient } from "@/lib/dataforseo/backlinks-types";
import { tryCreateDataForSeoClient } from "@/lib/dataforseo/client";
import { DEFAULT_MONTHLY_CAP_USD, type EnvLike } from "@/lib/dataforseo/config";
import type { SpendLedger } from "@/lib/dataforseo/spend";
import { createPrismaSpendLedger } from "@/lib/dataforseo/spend-prisma";
import { createPrismaKeywordCache } from "@/lib/seo/keywords-research/cache";
import type { KeywordCacheStore } from "@/lib/seo/keywords-research/engine-types";
import { createBacklinksStore, type BacklinksDb, type BacklinksStore } from "./store";

export interface BacklinksDeps {
  /** Client Prisma (défaut : le client partagé). */
  prisma?: BacklinksDb;
  /** Cache des résumés et relevés (`SeoLabsCache`), 30 jours. */
  cache: KeywordCacheStore;
  /** Compteur de dépense DataForSEO. */
  ledger: SpendLedger;
  /** Crée le client à la demande ; null = identifiants absents. Absent = jamais d'appel possible. */
  client?: () => BacklinksClient | null;
  /**
   * Client de l'intersection de domaines (écart de liens avec les concurrents) ; null = identifiants absents.
   * Absent = jamais d'appel possible.
   */
  intersection?: () => BacklinksIntersectionClient | null;
  env?: EnvLike;
  now?: () => Date;
  /** Plafond mensuel en dollars (défaut : `DATAFORSEO_MONTHLY_CAP_USD`). */
  capUsd?: number;
}

let sharedCache: KeywordCacheStore | null = null;

/**
 * Dépendances de production. Le client est créé à chaque demande (identifiants lus à l'exécution) ; le cache est unique
 * par processus (les appels identiques en vol sont ainsi partagés).
 */
export function defaultBacklinksDeps(): BacklinksDeps {
  const ledger = createPrismaSpendLedger();
  sharedCache ??= createPrismaKeywordCache();
  const env = process.env;
  return {
    cache: sharedCache,
    ledger,
    client: () => tryCreateDataForSeoClient({ ledger, env })?.backlinks ?? null,
    intersection: () => createBacklinksIntersectionClient({ ledger, env, capUsd: DEFAULT_MONTHLY_CAP_USD }),
    env,
    now: () => new Date(),
    capUsd: DEFAULT_MONTHLY_CAP_USD,
  };
}

export function nowOf(deps: Pick<BacklinksDeps, "now">): Date {
  return (deps.now ?? (() => new Date()))();
}

export function capOf(deps: Pick<BacklinksDeps, "capUsd">): number {
  return deps.capUsd ?? DEFAULT_MONTHLY_CAP_USD;
}

/** Le client DataForSEO, ou null si les identifiants sont absents. */
export function clientOf(deps: Pick<BacklinksDeps, "client">): BacklinksClient | null {
  return deps.client ? deps.client() : null;
}

/** Le client de l'intersection de domaines, ou null si les identifiants sont absents. */
export function intersectionOf(deps: Pick<BacklinksDeps, "intersection">): BacklinksIntersectionClient | null {
  return deps.intersection ? deps.intersection() : null;
}

export function storeOf(deps: Pick<BacklinksDeps, "prisma">): BacklinksStore {
  return createBacklinksStore(deps.prisma);
}
