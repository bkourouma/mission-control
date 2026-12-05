import type { DataForSeoLocation } from "./locations";

/**
 * Cache mémoire de la liste des lieux DataForSEO d'un pays (appel gratuit mais volumineux, et la liste change très rarement).
 * Les appels simultanés pour un même pays partagent une seule requête ; un échec n'est jamais mis en cache.
 */

/** Durée de conservation : 7 jours. */
export const LOCATIONS_CACHE_TTL_MS = 7 * 24 * 3_600_000;

export interface LocationsCache {
  get(countryIso: string, load: () => Promise<DataForSeoLocation[]>): Promise<DataForSeoLocation[]>;
  clear(): void;
}

export function createLocationsCache(options: { ttlMs?: number; now?: () => number } = {}): LocationsCache {
  const ttlMs = options.ttlMs ?? LOCATIONS_CACHE_TTL_MS;
  const now = options.now ?? Date.now;
  const done = new Map<string, { at: number; locations: DataForSeoLocation[] }>();
  const inflight = new Map<string, Promise<DataForSeoLocation[]>>();
  return {
    async get(countryIso, load) {
      const key = countryIso.trim().toLowerCase();
      const hit = done.get(key);
      if (hit && now() - hit.at < ttlMs) return hit.locations;
      const pending = inflight.get(key);
      if (pending) return pending;
      const promise = load()
        .then((locations) => {
          done.set(key, { at: now(), locations });
          return locations;
        })
        .finally(() => inflight.delete(key));
      inflight.set(key, promise);
      return promise;
    },
    clear() {
      done.clear();
      inflight.clear();
    },
  };
}

/** Cache partagé par le processus (une instance du serveur = un cache). */
export const sharedLocationsCache: LocationsCache = createLocationsCache();
