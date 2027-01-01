/**
 * Comparaison d'adresses de pages pour les contrôles avant mise en ligne. Logique pure, sans réseau.
 *
 * Deux adresses désignent la même page quand elles ne diffèrent que par « www. », la barre finale, le fragment ou des
 * paramètres de suivi publicitaire (`utm_*`, `gclid`, `fbclid`), qui ne changent jamais le contenu servi.
 */
import { normalizeHost } from "@/lib/search";
import { createUrlNormalizer } from "@/lib/seo/audit/crawl-url";

export const TRACKING_PARAMS = ["utm_*", "gclid", "fbclid"];

const stripTracking = createUrlNormalizer({ stripParams: TRACKING_PARAMS });

export interface PageUrlParts {
  protocol: string;
  /** Hôte normalisé : minuscules, sans « www. » ni port. */
  host: string;
  port: string;
  /** Chemin sans barre finale ; « / » pour la racine. */
  path: string;
  /** Paramètres conservés (sans ceux de suivi), « ? » compris ; vide sinon. */
  search: string;
}

/** Découpe une adresse http(s) en parties comparables ; null si elle est inutilisable. */
export function pageUrlParts(raw: string, base?: string): PageUrlParts | null {
  const normalized = stripTracking(raw, base);
  if (!normalized) return null;
  const u = new URL(normalized);
  const host = normalizeHost(u.hostname);
  if (!host) return null;
  return { protocol: u.protocol, host, port: u.port, path: u.pathname.replace(/\/+$/, "") || "/", search: u.search };
}

/** Clé de comparaison d'une page ; le protocole n'y entre que si `ignoreProtocol` est faux. Adresse illisible : texte brut. */
export function pageUrlKey(raw: string, opts: { ignoreProtocol?: boolean } = {}): string {
  const p = pageUrlParts(raw);
  if (!p) return raw.trim();
  return `${opts.ignoreProtocol ? "" : p.protocol}//${p.host}${p.port ? `:${p.port}` : ""}${p.path}${p.search}`;
}

export function samePage(a: string, b: string, opts: { ignoreProtocol?: boolean } = {}): boolean {
  return pageUrlKey(a, opts) === pageUrlKey(b, opts);
}
