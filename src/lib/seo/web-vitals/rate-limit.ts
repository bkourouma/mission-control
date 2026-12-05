/**
 * Limites du point d'entrée PUBLIC /api/ingest/web-vitals/[key] — en mémoire, dans un registre posé sur globalThis
 * (survit au rechargement à chaud des modules, comme VISIBILITY_REGISTRY_KEY). Un seul processus Next sert le dashboard :
 * les compteurs ne sont pas partagés entre processus (un redémarrage les remet à zéro, sans conséquence).
 *
 * Trois seaux à jetons (capacité = rafale admise, recharge continue) :
 *  - global : tous les envois confondus, avant tout accès à la base ;
 *  - recherches de clé : seules les clés ABSENTES du cache coûtent une lecture en base ; une inondation de clés inventées
 *    (chacune différente, donc jamais en cache) est plafonnée ici ;
 *  - par site (clé valide) : protège la table d'un site contre un envoi en boucle avec sa clé publique.
 * Cache des clés : positif (clé → site) et négatif (clé inconnue, révoquée ou site archivé), à durée de vie courte et taille
 * bornée (les plus anciennes entrées sont évincées). La gestion des clés (keys.ts) l'invalide aussitôt dans ce processus ;
 * un archivage fait ailleurs est pris en compte au plus tard après KEY_CACHE_TTL_MS.
 * Rien n'y est conservé sur le visiteur (ni adresse IP, ni agent utilisateur) : seules la clé publique et l'identifiant du site.
 */

export const WEB_VITALS_REGISTRY_KEY = "__accDashboardSeoWebVitalsRegistry";

export interface BucketLimit {
  /** Rafale admise. */
  capacity: number;
  /** Jetons rendus par seconde. */
  perSecond: number;
}

/** Par site : 120 envois par minute en continu (rafale 120). Au-delà, conseiller `data-sample` dans la balise. */
export const SITE_LIMIT: BucketLimit = { capacity: 120, perSecond: 2 };
/** Tous sites confondus : 600 par minute en continu (rafale 600). */
export const GLOBAL_LIMIT: BucketLimit = { capacity: 600, perSecond: 10 };
/** Lectures en base pour des clés absentes du cache : 30 par minute en continu (rafale 30). */
export const LOOKUP_LIMIT: BucketLimit = { capacity: 30, perSecond: 0.5 };
export const MAX_BEACONS_PER_MINUTE = SITE_LIMIT.perSecond * 60;

export const KEY_CACHE_TTL_MS = 60_000;
export const NEGATIVE_KEY_CACHE_TTL_MS = 120_000;
export const KEY_CACHE_MAX = 5_000;
export const SITE_BUCKETS_MAX = 5_000;

interface Bucket {
  tokens: number;
  updatedAt: number;
}

interface CachedKey {
  /** Site de la clé, ou null : clé refusée (inconnue, révoquée, site archivé). */
  siteId: string | null;
  expiresAt: number;
}

interface WebVitalsRegistry {
  global: Bucket;
  lookups: Bucket;
  sites: Map<string, Bucket>;
  keys: Map<string, CachedKey>;
}

const freshBucket = (limit: BucketLimit, now: number): Bucket => ({ tokens: limit.capacity, updatedAt: now });

function getRegistry(): WebVitalsRegistry {
  const g = globalThis as unknown as Record<string, Partial<WebVitalsRegistry> | undefined>;
  const reg = (g[WEB_VITALS_REGISTRY_KEY] ??= {});
  const now = Date.now();
  reg.global ??= freshBucket(GLOBAL_LIMIT, now);
  reg.lookups ??= freshBucket(LOOKUP_LIMIT, now);
  reg.sites ??= new Map();
  reg.keys ??= new Map();
  return reg as WebVitalsRegistry;
}

/** Retire un jeton s'il en reste (après recharge) ; faux sinon. PURE sur le seau passé (le mute). */
export function takeToken(bucket: Bucket, limit: BucketLimit, now: number): boolean {
  const elapsed = Math.max(0, now - bucket.updatedAt) / 1000;
  bucket.tokens = Math.min(limit.capacity, bucket.tokens + elapsed * limit.perSecond);
  bucket.updatedAt = now;
  if (bucket.tokens < 1) return false;
  bucket.tokens -= 1;
  return true;
}

/** Map bornée : évince les entrées les plus anciennes (ordre d'insertion) au-delà de `max`. */
function boundMap<V>(map: Map<string, V>, max: number): void {
  while (map.size > max) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

export const allowGlobal = (now: number): boolean => takeToken(getRegistry().global, GLOBAL_LIMIT, now);
export const allowLookup = (now: number): boolean => takeToken(getRegistry().lookups, LOOKUP_LIMIT, now);

export function allowSite(siteId: string, now: number): boolean {
  const { sites } = getRegistry();
  let bucket = sites.get(siteId);
  if (!bucket) {
    bucket = freshBucket(SITE_LIMIT, now);
    sites.set(siteId, bucket);
    boundMap(sites, SITE_BUCKETS_MAX);
  }
  return takeToken(bucket, SITE_LIMIT, now);
}

/** Résultat du cache pour une clé : absent, ou présent avec le site (null = clé refusée). */
export function cachedKey(key: string, now: number): { hit: false } | { hit: true; siteId: string | null } {
  const { keys } = getRegistry();
  const entry = keys.get(key);
  if (!entry) return { hit: false };
  if (entry.expiresAt <= now) {
    keys.delete(key);
    return { hit: false };
  }
  return { hit: true, siteId: entry.siteId };
}

export function rememberKey(key: string, siteId: string | null, now: number): void {
  const { keys } = getRegistry();
  keys.delete(key); // réinsérée en fin : l'ordre d'insertion reste celui de la fraîcheur
  keys.set(key, { siteId, expiresAt: now + (siteId ? KEY_CACHE_TTL_MS : NEGATIVE_KEY_CACHE_TTL_MS) });
  boundMap(keys, KEY_CACHE_MAX);
}

/** Oublie une clé (création, régénération, révocation) : la prochaine requête relit la base. */
export function forgetKey(key: string | null | undefined): void {
  if (key) getRegistry().keys.delete(key);
}

/** Tests : remet le registre à neuf. */
export function resetWebVitalsRegistry(): void {
  const g = globalThis as unknown as Record<string, unknown>;
  delete g[WEB_VITALS_REGISTRY_KEY];
}

/** Tests : tailles courantes (pour vérifier les bornes). */
export function webVitalsRegistrySizes(): { keys: number; sites: number } {
  const reg = getRegistry();
  return { keys: reg.keys.size, sites: reg.sites.size };
}
