import { hostMatchesDomain, isGoogleHost, normalizeDomain } from "@/lib/dataforseo/domain";
import { seDomainForLocationCode } from "@/lib/dataforseo/locations";
import { findOwnRank, ownedFeatures, toRankResults, type ParsedSerp } from "@/lib/dataforseo/serp-parse";
import { matchesGscPage, pageScopeRule } from "@/lib/seo/scope-filter";
import { resolveKeywordPlace } from "@/lib/seo/rank-place";
import { domainAliasesFor } from "@/lib/seo/superviseur/blog/site-profiles";
import { ON_DEMAND_TAG_SUFFIX } from "@/lib/seo/rank-releve-types";
import { MAX_HOLDERS_PER_FEATURE, RANK_DEVICES, type FeatureHolders, type IsoDay, type RankDevice } from "@/lib/seo/rank-types";
import type { SiteScope } from "@/lib/seo/types";

/**
 * Logique pure de la collecte hebdomadaire des positions : étiquettes de tâches, construction d'un relevé depuis une réponse SERP,
 * combinaisons attendues (mot-clé x appareil). Aucun accès à la base ni au réseau ici.
 */

// ─────────────────────────────────────────────────────────────
// Étiquette de tâche
// ─────────────────────────────────────────────────────────────

/** Clé unique d'un relevé, portée par l'étiquette de la tâche DataForSEO. */
export interface RankKey {
  keywordId: string;
  device: RankDevice;
  locationCode: number;
  /** Lundi (UTC) de la semaine de PLANIFICATION. */
  weekStart: IsoDay;
  /** Relevé à la demande : l'étiquette porte le suffixe `:od` (propriété absente pour un relevé hebdomadaire). */
  onDemand?: boolean;
}

const TAG_RE = /^acc:(.+):([dm]):(\d{1,9}):(\d{4}-\d{2}-\d{2})(:od)?$/;

/** `acc:<keywordId>:<d|m>:<locationCode>:<weekStart>` + `:od` pour un relevé à la demande. */
export function buildRankTag(key: RankKey): string {
  return `acc:${key.keywordId}:${key.device === "mobile" ? "m" : "d"}:${key.locationCode}:${key.weekStart}${key.onDemand ? ON_DEMAND_TAG_SUFFIX : ""}`;
}

/** Étiquette hebdomadaire équivalente (sans le suffixe `:od`). */
export function baseRankTag(tag: string): string {
  return tag.endsWith(ON_DEMAND_TAG_SUFFIX) ? tag.slice(0, -ON_DEMAND_TAG_SUFFIX.length) : tag;
}

/** Clé d'un relevé depuis une étiquette ; null pour toute étiquette qui n'est pas la nôtre ou qui est malformée. */
export function parseRankTag(tag: string | null | undefined): RankKey | null {
  if (!tag) return null;
  const m = TAG_RE.exec(tag);
  if (!m) return null;
  const weekStart = m[4]!;
  const date = new Date(`${weekStart}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== weekStart) return null;
  const key: RankKey = { keywordId: m[1]!, device: m[2] === "m" ? "mobile" : "desktop", locationCode: Number(m[3]), weekStart };
  if (m[5]) key.onDemand = true;
  return key;
}

/** Clé texte d'une combinaison (comparaisons d'ensembles). */
export function rankKeyString(key: RankKey): string {
  return `${key.keywordId}|${key.device}|${key.locationCode}|${key.weekStart}`;
}

// ─────────────────────────────────────────────────────────────
// Relevé depuis une réponse SERP
// ─────────────────────────────────────────────────────────────

export interface RankSite {
  domain: string;
  scope: SiteScope;
  scopeValue: string;
}

/** URL propre pour `SeoRankCheck.url` : jamais une redirection Google non déballée (`google.com/goto?...`). */
function cleanRankedUrl(url: string | null): string | null {
  return url && !isGoogleHost(url) ? url : null;
}

/** Position du site : premier résultat naturel du domaine (ou de l'un de ses alias officiels) ; pour un sous-dossier ou une page, premier résultat dont l'URL est dans la portée. */
export function ownRankInScope(parsed: ParsedSerp, site: RankSite): { rank: number; url: string | null } | null {
  const rule = site.scope === "SUBFOLDER" || site.scope === "URL" ? pageScopeRule(site.scope, site.scopeValue) : null;
  if (!rule) {
    const domains = site.scope === "DOMAIN" ? domainAliasesFor(site.domain) : [site.domain];
    for (const o of parsed.organic) {
      if (domains.some((d) => hostMatchesDomain(o.domain, d))) return { rank: o.rank, url: cleanRankedUrl(o.url) };
    }
    return findOwnRank(parsed, site.domain);
  }
  for (const o of parsed.organic) {
    const url = cleanRankedUrl(o.url);
    if (url && matchesGscPage(url, rule)) return { rank: o.rank, url };
  }
  return null;
}

/** Champs d'une ligne SeoRankCheck (hors clé) déduits d'une réponse SERP. */
export interface RankCheckData {
  position: number | null;
  url: string | null;
  features: string;
  ownFeatures: string;
  /** JSON compact : { <élément>: [domaines occupants] }, éléments présents avec au moins un domaine seulement. */
  featureHolders: string;
  results: string;
  checkedAt: Date;
  languageCode: string;
  source: "dataforseo";
  taskId: string;
}

/**
 * Occupants des éléments de la page : uniquement les éléments présents avec au moins un domaine, domaines normalisés (minuscules,
 * sans www.), sans doublon, dans l'ordre d'apparition, `MAX_HOLDERS_PER_FEATURE` au plus. Si la coupe écartait le domaine du site,
 * il remplace le dernier retenu : l'occupation du site reste cohérente avec `ownFeatures`.
 */
export function buildFeatureHolders(parsed: ParsedSerp, siteDomain: string): FeatureHolders {
  const out: FeatureHolders = {};
  for (const feature of parsed.features) {
    const domains = [...new Set((parsed.featureDomains[feature] ?? []).map(normalizeDomain).filter(Boolean))];
    if (domains.length === 0) continue;
    const kept = domains.slice(0, MAX_HOLDERS_PER_FEATURE);
    if (!kept.some((d) => hostMatchesDomain(d, siteDomain))) {
      const own = domains.find((d) => hostMatchesDomain(d, siteDomain));
      if (own) kept[kept.length - 1] = own;
    }
    out[feature] = kept;
  }
  return out;
}

export function buildRankData(parsed: ParsedSerp, site: RankSite, taskId: string, fallbackLanguage: string): RankCheckData {
  const own = ownRankInScope(parsed, site);
  return {
    position: own ? own.rank : null,
    url: own ? cleanRankedUrl(own.url) : null,
    features: JSON.stringify(parsed.features),
    ownFeatures: JSON.stringify(ownedFeatures(parsed, site.domain)),
    featureHolders: JSON.stringify(buildFeatureHolders(parsed, site.domain)),
    results: JSON.stringify(toRankResults(parsed)),
    checkedAt: parsed.checkedAt,
    languageCode: parsed.languageCode || fallbackLanguage,
    source: "dataforseo",
    taskId,
  };
}

// ─────────────────────────────────────────────────────────────
// Combinaisons attendues
// ─────────────────────────────────────────────────────────────

export interface PlanSite {
  id: string;
  domain: string;
  country: string;
  language: string;
}

export interface PlanKeyword {
  id: string;
  query: string;
  seoSiteId: string;
  locationCode: number | null;
  languageCode: string | null;
  createdAt: Date;
}

export interface PlannedTask extends RankKey {
  siteId: string;
  query: string;
  languageCode: string;
  seDomain?: string;
  tag: string;
}

/**
 * Toutes les combinaisons attendues pour la semaine, dans un ordre stable (site, mot-clé par date de création puis identifiant,
 * ordinateur puis mobile). `skippedNoLocation` = nombre de MOTS-CLÉS (pas de combinaisons) dont le pays est inconnu.
 */
export function expandCombinations(sites: PlanSite[], keywords: PlanKeyword[], weekStart: IsoDay): { tasks: PlannedTask[]; skippedNoLocation: number } {
  const siteOrder = new Map(sites.map((s, i) => [s.id, i]));
  const siteById = new Map(sites.map((s) => [s.id, s]));
  const sorted = keywords
    .filter((k) => siteOrder.has(k.seoSiteId))
    .sort(
      (a, b) =>
        siteOrder.get(a.seoSiteId)! - siteOrder.get(b.seoSiteId)! ||
        a.createdAt.getTime() - b.createdAt.getTime() ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
  const tasks: PlannedTask[] = [];
  let skippedNoLocation = 0;
  for (const k of sorted) {
    const site = siteById.get(k.seoSiteId)!;
    const place = resolveKeywordPlace(k, site);
    if (!place) {
      skippedNoLocation++;
      continue;
    }
    const seDomain = seDomainForLocationCode(place.locationCode, site.country);
    for (const device of RANK_DEVICES) {
      const key: RankKey = { keywordId: k.id, device, locationCode: place.locationCode, weekStart };
      tasks.push({
        ...key,
        siteId: k.seoSiteId,
        query: k.query,
        languageCode: place.languageCode,
        ...(seDomain ? { seDomain } : {}),
        tag: buildRankTag(key),
      });
    }
  }
  return { tasks, skippedNoLocation };
}
