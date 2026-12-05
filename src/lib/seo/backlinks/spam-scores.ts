/**
 * Score de spam par ligne, relu dans le cache du dernier relevé (`SeoLabsCache`, via `KeywordCacheStore`).
 *
 * Les tables `SeoBacklink` et `SeoReferringDomain` n'ont pas de colonne de score : le relevé met en cache la réponse
 * analysée de chaque appel (`{ v: 1, data }`), et c'est elle qui porte `spamScore` pour chaque domaine et chaque lien.
 * On lit ce cache MÊME PÉRIMÉ (il n'est jamais purgé) : c'est la source du score du dernier relevé.
 * Absent, illisible ou en erreur : tables vides, donc score `null` (affiché « — »), jamais d'erreur ni d'appel payant.
 */
import { normalizeDomain } from "@/lib/dataforseo/domain";
import type { KeywordCacheStore } from "@/lib/seo/keywords-research/engine-types";
import { backlinksTarget } from "./cost";
import { cleanSpamScore } from "./toxicity";
import { BACKLINKS_CACHE_KINDS, BACKLINKS_CACHE_LANGUAGE_CODE, BACKLINKS_CACHE_LOCATION_CODE, SURVEY_LIMITS } from "./types";

export interface SpamScores {
  /** Domaine référent (minuscules, sans « www. ») → score 0-100. */
  domains: Map<string, number>;
  /** Clé `linkKey(urlFrom, urlTo)` → score 0-100. */
  links: Map<string, number>;
}

export const emptySpamScores = (): SpamScores => ({ domains: new Map(), links: new Map() });

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Clé d'un lien : page source et page cible, séparées par un caractère nul. */
export function linkKey(urlFrom: string, urlTo: string): string {
  return `${urlFrom}\u0000${urlTo}`;
}

/** Clé d'un domaine référent (même normalisation que le reste du module). */
export function domainKey(domain: string): string {
  return normalizeDomain(domain);
}

function itemsOf(payload: unknown): unknown[] {
  if (!isRecord(payload) || payload.v !== 1 || !isRecord(payload.data)) return [];
  const items = payload.data.items;
  return Array.isArray(items) ? items : [];
}

async function readPayload(cache: KeywordCacheStore, kind: string, target: string): Promise<unknown[]> {
  try {
    const entry = await cache.get(kind, target, BACKLINKS_CACHE_LOCATION_CODE, BACKLINKS_CACHE_LANGUAGE_CODE);
    return entry ? itemsOf(entry.payload) : [];
  } catch {
    return [];
  }
}

/** Domaine d'un lien : `domainFrom` s'il est lisible, sinon l'hôte de la page source ; clé normalisée, vide si illisible. */
function linkDomainKey(domainFrom: unknown, urlFrom: string): string {
  const fromField = typeof domainFrom === "string" ? domainKey(domainFrom) : "";
  if (fromField) return fromField;
  try {
    return domainKey(new URL(urlFrom).hostname);
  } catch {
    return domainKey(urlFrom);
  }
}

/** Tables de scores du dernier relevé de `siteDomain` ; vides si le cache n'a rien de lisible. */
export async function readSpamScores(cache: KeywordCacheStore, siteDomain: string): Promise<SpamScores> {
  const out = emptySpamScores();
  const d = normalizeDomain(siteDomain);
  if (!d) return out;

  for (const item of await readPayload(cache, BACKLINKS_CACHE_KINDS.domains, backlinksTarget("domains", d, SURVEY_LIMITS))) {
    if (!isRecord(item) || typeof item.domain !== "string") continue;
    const score = cleanSpamScore(item.spamScore);
    const key = domainKey(item.domain);
    if (score !== null && key && !out.domains.has(key)) out.domains.set(key, score);
  }
  // Score dérivé d'un domaine sans score propre : le plus élevé de ceux de ses liens notés.
  const derived = new Map<string, number>();
  for (const item of await readPayload(cache, BACKLINKS_CACHE_KINDS.links, backlinksTarget("links", d, SURVEY_LIMITS))) {
    if (!isRecord(item) || typeof item.urlFrom !== "string" || typeof item.urlTo !== "string") continue;
    const score = cleanSpamScore(item.spamScore);
    const key = linkKey(item.urlFrom, item.urlTo);
    if (score === null) continue;
    if (!out.links.has(key)) out.links.set(key, score);
    const dk = linkDomainKey(item.domainFrom, item.urlFrom);
    if (dk && score > (derived.get(dk) ?? -1)) derived.set(dk, score);
  }
  for (const [dk, score] of derived) if (!out.domains.has(dk)) out.domains.set(dk, score);
  return out;
}
