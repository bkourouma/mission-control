/**
 * Petit cache en mémoire avec durée de vie, pour les appels à des services externes (Umami, Google) :
 * le tableau se rafraîchit souvent, mais ces chiffres bougent lentement et Google limite le nombre de requêtes.
 * On met en cache la PROMESSE : deux requêtes simultanées partagent un seul appel.
 */
export function createTtlCache() {
  const store = new Map<string, { at: number; value: Promise<unknown> }>();

  return {
    get<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
      const hit = store.get(key);
      if (hit && Date.now() - hit.at < ttlMs) return hit.value as Promise<T>;
      const value = load();
      store.set(key, { at: Date.now(), value });
      // Un échec ne doit pas rester en cache : on réessaiera au prochain appel.
      value.catch(() => store.delete(key));
      return value;
    },
    delete(key: string): void {
      store.delete(key);
    },
    clear(): void {
      store.clear();
    },
  };
}
