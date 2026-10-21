/**
 * Sonde des liens externes (lot 1 « seo-audit ») : connaître le code de réponse de la cible d'un lien qui sort du site.
 *
 * Une requête HEAD (sans suivre de redirection) par cible externe DISTINCTE, dans la limite d'un budget par audit ; résultat gardé
 * par adresse. Si le serveur refuse HEAD (405 ou 501), un GET borné à un octet. Le récupérateur reçu est celui des liens externes
 * (hôtes publics seulement, jamais d'identifiants) : une adresse privée y est refusée, ce qui donne « code inconnu ». Aucune erreur
 * ne remonte à l'appelant.
 *
 * Temps ajouté à un audit (sondes séquentielles, cadencées par `pace` comme les pages) : au pire 200 cibles × (HEAD de 8 s de délai
 * + éventuel GET de repli de 8 s) + la pause de cadence entre chaque requête, soit jusqu'à ~27 min pour 200 cibles toutes lentes
 * (~53 min si toutes refusent HEAD). Cas courant : un HEAD répond en quelques centaines de ms, donc quelques dizaines de secondes à
 * quelques minutes selon la cadence. Le budget `max` (200 par défaut) borne ce coût.
 */
import type { GuardedFetcher } from "./crawl-types";

/** Délai d'une sonde, en ms. */
export const EXTERNAL_PROBE_TIMEOUT_MS = 8_000;

export interface ExternalProber {
  /** Code de la première réponse de la cible, ou null (erreur, adresse refusée, budget épuisé, pas de récupérateur). */
  statusOf(url: string): Promise<number | null>;
  /** Cibles distinctes sondées (HEAD envoyé) jusqu'ici. */
  readonly count: number;
}

export function createExternalProber(opts: { fetcher: GuardedFetcher | null | undefined; max: number; pace: () => Promise<void> }): ExternalProber {
  const { fetcher, pace } = opts;
  const max = Math.max(0, Math.floor(opts.max));
  const cache = new Map<string, number | null>();
  let count = 0;

  async function probe(url: string): Promise<number | null> {
    if (!fetcher) return null;
    try {
      await pace();
      let res = await fetcher.fetchOnce({ url, method: "HEAD", timeoutMs: EXTERNAL_PROBE_TIMEOUT_MS });
      if (res.status === 405 || res.status === 501) {
        await pace();
        res = await fetcher.fetchOnce({ url, method: "GET", maxBytes: 1, timeoutMs: EXTERNAL_PROBE_TIMEOUT_MS });
      }
      return res.status;
    } catch {
      return null; // erreur réseau ou garde (adresse privée, port refusé…) : code inconnu, on continue
    }
  }

  return {
    async statusOf(url: string): Promise<number | null> {
      if (!fetcher) return null;
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        return null;
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
      parsed.hash = "";
      const key = parsed.href;
      if (cache.has(key)) return cache.get(key) ?? null;
      if (count >= max) return null; // budget épuisé : ce lien garde un code vide
      count++;
      const status = await probe(key);
      cache.set(key, status);
      return status;
    },
    get count() {
      return count;
    },
  };
}
