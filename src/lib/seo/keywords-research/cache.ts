/**
 * Cache des recherches de mots-clés : table `SeoLabsCache` (clé unique [kind, target, lieu, langue]), validité de 30 jours
 * (`isLabsCacheFresh` de rank-types.ts). `kind` et `target` viennent de cost.ts (`LABS_CACHE_KINDS`, `keywordCacheTarget`).
 * Les dépendances sont injectables : les tests utilisent le cache en mémoire, sans base.
 */
import { LABS_CACHE_TTL_DAYS, isLabsCacheFresh } from "@/lib/seo/rank-types";
import type { KeywordCacheEntry, KeywordCacheStore } from "./engine-types";

const DAY_MS = 86_400_000;

/** Cache en mémoire (tests). */
export function createMemoryKeywordCache(): KeywordCacheStore & { readonly rows: Map<string, KeywordCacheEntry> } {
  const rows = new Map<string, KeywordCacheEntry>();
  const key = (kind: string, target: string, loc: number, lang: string) => [kind, target, loc, lang].join("\u0000");
  return {
    rows,
    async get(kind, target, loc, lang) {
      const row = rows.get(key(kind, target, loc, lang));
      return row ? { ...row } : null;
    },
    async put(kind, target, loc, lang, entry) {
      rows.set(key(kind, target, loc, lang), { ...entry });
    },
  };
}

/** Interface structurelle minimale de Prisma pour `SeoLabsCache` (testable avec un faux). */
export interface KeywordCachePrismaLike {
  seoLabsCache: {
    findUnique(args: {
      where: { kind_target_locationCode_languageCode: { kind: string; target: string; locationCode: number; languageCode: string } };
    }): Promise<{ payload: string; itemCount: number; collectedAt: Date } | null>;
    upsert(args: {
      where: { kind_target_locationCode_languageCode: { kind: string; target: string; locationCode: number; languageCode: string } };
      create: { kind: string; target: string; locationCode: number; languageCode: string; payload: string; itemCount: number; collectedAt: Date };
      update: { payload: string; itemCount: number; collectedAt: Date };
    }): Promise<unknown>;
  };
}

/** Cache adossé au modèle Prisma `SeoLabsCache` (client Prisma partagé importé à la première utilisation). */
export function createPrismaKeywordCache(prisma?: KeywordCachePrismaLike): KeywordCacheStore {
  let client = prisma;
  async function db(): Promise<KeywordCachePrismaLike> {
    if (!client) client = (await import("@/lib/db")).prisma as unknown as KeywordCachePrismaLike;
    return client;
  }
  const where = (kind: string, target: string, locationCode: number, languageCode: string) => ({
    kind_target_locationCode_languageCode: { kind, target, locationCode, languageCode },
  });
  return {
    async get(kind, target, locationCode, languageCode) {
      const row = await (await db()).seoLabsCache.findUnique({ where: where(kind, target, locationCode, languageCode) });
      if (!row) return null;
      try {
        return { payload: JSON.parse(row.payload) as unknown, itemCount: row.itemCount, collectedAt: row.collectedAt };
      } catch {
        return null; // charge utile illisible = absente
      }
    },
    async put(kind, target, locationCode, languageCode, entry) {
      const payload = JSON.stringify(entry.payload);
      await (await db()).seoLabsCache.upsert({
        where: where(kind, target, locationCode, languageCode),
        create: { kind, target, locationCode, languageCode, payload, itemCount: entry.itemCount, collectedAt: entry.collectedAt },
        update: { payload, itemCount: entry.itemCount, collectedAt: entry.collectedAt },
      });
    },
  };
}

/** Une entrée de cache de moins de 30 jours à la date `now`. */
export function isKeywordCacheFresh(entry: Pick<KeywordCacheEntry, "collectedAt">, now: Date): boolean {
  return isLabsCacheFresh(entry.collectedAt, now);
}

/** Jour « AAAA-MM-JJ » (UTC) d'une date de collecte, pour la mention « données du … ». */
export function cacheDataDate(collectedAt: Date): string {
  return collectedAt.toISOString().slice(0, 10);
}

/** Fin de validité d'une entrée (collecte + 30 jours). */
export function cacheExpiresAt(collectedAt: Date): Date {
  return new Date(collectedAt.getTime() + LABS_CACHE_TTL_DAYS * DAY_MS);
}

// ─────────────────────────────────────────────────────────────
// Appels en vol partagés
// ─────────────────────────────────────────────────────────────

const inFlightByCache = new WeakMap<KeywordCacheStore, Map<string, Promise<unknown>>>();

/**
 * Exécute `task` une seule fois par clé et par cache : un appel identique déjà en vol dans le processus est rejoint
 * (même résultat, même rejet), jamais relancé, donc jamais payé deux fois.
 */
export function shareInFlight<T>(cache: KeywordCacheStore, key: string, task: () => Promise<T>): Promise<T> {
  const map = inFlightByCache.get(cache) ?? new Map<string, Promise<unknown>>();
  inFlightByCache.set(cache, map);
  const running = map.get(key) as Promise<T> | undefined;
  if (running) return running;
  const promise = task().finally(() => {
    if (map.get(key) === promise) map.delete(key);
  });
  map.set(key, promise);
  return promise;
}

/**
 * Purge de la base les entrées de cache SERP polluées par "google.com" dans leur domaine.
 */
export async function purgeCorruptedGoogleSerpCache(prisma?: {
  seoLabsCache: {
    deleteMany(args: { where: { kind: string; payload: { contains: string } } }): Promise<{ count: number }>;
  };
}): Promise<number> {
  const client = prisma ?? (((await import("@/lib/db")).prisma as unknown) as {
    seoLabsCache: { deleteMany(args: { where: { kind: string; payload: { contains: string } } }): Promise<{ count: number }> };
  });
  if (!client?.seoLabsCache?.deleteMany) return 0;
  try {
    const res = await client.seoLabsCache.deleteMany({
      where: {
        kind: "serp",
        payload: { contains: '"google.com"' },
      },
    });
    return res.count;
  } catch {
    return 0;
  }
}
