import { hostMatchesDomain, isGoogleGotoUrl, isGoogleHost, isValidResolvedDomain, normalizeDomain } from "@/lib/dataforseo/domain";
import { DATAFORSEO_NO_SEARCH_RESULTS_CODE, DATAFORSEO_PARTIAL_RESULTS_CODE } from "@/lib/dataforseo/errors";
import { seDomainForLocationCode } from "@/lib/dataforseo/locations";
import { findOwnRank, ownedFeatures, toRankResults, type ParsedOrganic, type ParsedSerp } from "@/lib/dataforseo/serp-parse";
import { matchesGscPage, pageScopeRule } from "@/lib/seo/scope-filter";
import { FULL_DEPTH_READ, isFullDepth } from "@/lib/seo/rank-measure";
import { resolveKeywordPlace } from "@/lib/seo/rank-place";
import { domainAliasesFor } from "@/lib/seo/superviseur/blog/site-profiles";
import { CONFIRM_TAG_SUFFIX, ON_DEMAND_TAG_SUFFIX } from "@/lib/seo/rank-releve-types";
import {
  MAX_HOLDERS_PER_FEATURE,
  MAX_OWN_URLS,
  RANK_DEPTH,
  RANK_DEVICES,
  weekStartOf,
  type FeatureHolders,
  type IsoDay,
  type OwnUrlEntry,
  type RankCheckStatus,
  type RankConfirmStatus,
  type RankDevice,
  type RankStatusReason,
} from "@/lib/seo/rank-types";
import type { SiteScope } from "@/lib/seo/types";

/**
 * Logique pure de la collecte hebdomadaire des positions : étiquettes de tâches, construction d'un relevé depuis une réponse SERP,
 * classification qualité (`OK` / `ERREUR` / `SUSPECT`), combinaisons attendues (mot-clé x appareil). Aucun accès à la base ni au réseau ici.
 */

// ─────────────────────────────────────────────────────────────
// Constantes de qualité SERP et de confirmation `:cf`
// ─────────────────────────────────────────────────────────────

/** Nombre minimal de résultats organiques résolus (domaine TLD valide hors Google) pour une SERP jugée saine. */
export const SERP_MIN_RESOLVED_ORGANIC = 10;
/** Ratio maximal d'items organiques `google.com/goto` non résolus avant de marquer la SERP en `ERREUR`. */
export const SERP_MAX_GOTO_RATIO = 0.3;
/** Fenêtre maximale (jours) d'un relevé `OK` précédent pour qualifier une chute brutale en `SUSPECT`. */
export const SUSPECT_RECENT_WINDOW_DAYS = 14;
/** Position précédente ≤ 20 passant à `null` -> `SUSPECT`. */
export const SUSPECT_TOP_POSITION_MAX = 20;
/** Position précédente ≤ 50 d'un mot-clé prioritaire passant à `null` -> `SUSPECT`. */
export const SUSPECT_PRIORITY_POSITION_MAX = 50;
/** Au-delà de ce rang, la disparition d'un mot-clé non prioritaire ne vaut pas une confirmation payante. */
export const CONFIRM_PREVIOUS_POSITION_MAX = 50;
/** Résultats rendus par page demandée à DataForSEO (100 rangs = 10 pages). */
const RESULTS_PER_PAGE = 10;
/** Même si toutes les pages sont annoncées lues, moins de rangs que cela ne prouve pas que la page de résultats est complète. */
const COMPLETE_MIN_DEPTH = 50;
/** Chute numérique > 50 places entre deux relevés récents -> `SUSPECT`. */
export const SUSPECT_DROP_PLACES_THRESHOLD = 50;
/** Effet « salve » : au moins 3 mots-clés ou ≥ 30 % (et ≥ 2 mots-clés) des classés de la semaine précédente passent à `null`. */
export const BURST_DROP_MIN_KEYWORDS = 3;
export const BURST_DROP_MIN_RATIO = 0.3;

/** Délai minimal avant d'envoyer une confirmation `:cf` (évite de retomber sur le même proxy dégradé). */
export const CONFIRM_MIN_DELAY_MS = 20 * 60_000;
/** Plafond hebdomadaire maximal de confirmations `:cf` par site. */
export const CONFIRM_MAX_PER_SITE_WEEK = 15;
/** Fraction maximale des mots-clés suivis d'un site confirmables par semaine. */
export const CONFIRM_SITE_WEEK_RATIO = 0.2;
/** Réserve budgétaire mensuelle strictement préservée sur le plafond 50 USD (aucun `:cf` si `remainingUsd - batchCostUsd < 5`). */
export const CONFIRM_BUDGET_RESERVE_USD = 5;

/** Plafond hebdomadaire de confirmations `:cf` autorisées pour un site selon son nombre de mots-clés suivis. */
export function maxConfirmPerSiteWeek(trackedKeywordsCount: number): number {
  if (!Number.isFinite(trackedKeywordsCount) || trackedKeywordsCount <= 0) return 0;
  return Math.min(CONFIRM_MAX_PER_SITE_WEEK, Math.max(1, Math.ceil(CONFIRM_SITE_WEEK_RATIO * trackedKeywordsCount)));
}

export interface ConfirmRankInput {
  status: string;
  /** Dernier rang sûr (moins de 15 jours) avant ce relevé ; null = aucun. */
  previousPosition: number | null;
  /** Mot-clé portant l'étiquette prioritaire du site. */
  isPriority: boolean;
}

/**
 * Ordre de passage des confirmations quand le plafond ne suffit pas (le plus petit d'abord) ; null = ne vaut pas une confirmation.
 *  0. chute d'un mot-clé prioritaire ; 1, 2, 3. ancien rang dans le top 3, le top 10, le top 20 ; 4. relevé illisible d'un mot-clé
 *  du top 20 ; 5. le reste. Un ancien rang au-delà de 50 sans étiquette prioritaire n'est jamais confirmé.
 */
export function confirmTier({ status, previousPosition: prev, isPriority }: ConfirmRankInput): number | null {
  if (!isPriority && prev !== null && prev > CONFIRM_PREVIOUS_POSITION_MAX) return null;
  if (status === "SUSPECT") {
    if (isPriority) return 0;
    if (prev !== null && prev <= 3) return 1;
    if (prev !== null && prev <= 10) return 2;
    if (prev !== null && prev <= SUSPECT_TOP_POSITION_MAX) return 3;
  } else if (prev !== null && prev <= SUSPECT_TOP_POSITION_MAX) return 4;
  return 5;
}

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
  /** Relevé de confirmation automatique bornée : l'étiquette porte le suffixe `:cf`. */
  confirm?: boolean;
}

const TAG_RE = /^acc:(.+):([dm]):(\d{1,9}):(\d{4}-\d{2}-\d{2})(:od|:cf)?$/;

/** `acc:<keywordId>:<d|m>:<locationCode>:<weekStart>` + `:od` (à la demande) ou `:cf` (confirmation). */
export function buildRankTag(key: RankKey): string {
  const suffix = key.confirm ? CONFIRM_TAG_SUFFIX : key.onDemand ? ON_DEMAND_TAG_SUFFIX : "";
  return `acc:${key.keywordId}:${key.device === "mobile" ? "m" : "d"}:${key.locationCode}:${key.weekStart}${suffix}`;
}

/** Étiquette hebdomadaire équivalente (sans le suffixe `:od` ni `:cf`). */
export function baseRankTag(tag: string): string {
  if (tag.endsWith(ON_DEMAND_TAG_SUFFIX)) return tag.slice(0, -ON_DEMAND_TAG_SUFFIX.length);
  if (tag.endsWith(CONFIRM_TAG_SUFFIX)) return tag.slice(0, -CONFIRM_TAG_SUFFIX.length);
  return tag;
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
  if (m[5] === ON_DEMAND_TAG_SUFFIX) key.onDemand = true;
  else if (m[5] === CONFIRM_TAG_SUFFIX) key.confirm = true;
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

/** URL propre pour `SeoRankCheck.url` / `ownUrls` : jamais une redirection Google non déballée (`google.com/goto?...`). */
function cleanRankedUrl(url: string | null): string | null {
  return url && !isGoogleHost(url) ? url : null;
}

export type OwnScopeInput = SiteScope | { scope: SiteScope; scopeValue: string };

/**
 * Jusqu'à 5 couples `[rang, url]` propres du domaine (ou de ses alias officiels) trouvés dans les résultats organiques,
 * dans l'ordre des rangs, sans jamais inclure `google.com/goto`, en respectant la portée `SUBFOLDER` / `URL`.
 */
export function ownUrlsInScope(
  organic: readonly ParsedOrganic[],
  domain: string,
  scope: OwnScopeInput = "DOMAIN",
  aliases?: readonly string[],
): OwnUrlEntry[] {
  const scopeKind: SiteScope = typeof scope === "string" ? scope : scope.scope;
  const scopeValue = typeof scope === "string" ? domain : scope.scopeValue;
  const rule = scopeKind === "SUBFOLDER" || scopeKind === "URL" ? pageScopeRule(scopeKind, scopeValue) : null;
  const domains = rule
    ? []
    : aliases !== undefined
      ? [...new Set([domain, ...aliases].map(normalizeDomain).filter(Boolean))]
      : scopeKind === "DOMAIN"
        ? domainAliasesFor(domain)
        : [normalizeDomain(domain)].filter(Boolean);

  const out: OwnUrlEntry[] = [];
  const seen = new Set<string>();
  for (const o of organic) {
    if (out.length >= MAX_OWN_URLS) break;
    const url = cleanRankedUrl(o.url);
    if (!url) continue;
    if (rule) {
      if (!matchesGscPage(url, rule)) continue;
    } else if (!domains.some((d) => hostMatchesDomain(o.domain, d))) {
      continue;
    }
    if (seen.has(url)) continue;
    seen.add(url);
    out.push([o.rank, url]);
  }
  return out;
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

/** Champs d'une ligne SeoRankCheck (hors clé et statut de classification) déduits d'une réponse SERP. */
export interface RankCheckData {
  position: number | null;
  url: string | null;
  /** JSON compact : [[rang, url], …] (max 5 URLs propres du domaine dans le top 100, jamais `google.com/goto`). */
  ownUrls: string;
  /** Nombre de résultats organiques résolus avec domaine TLD valide hors Google. */
  organicCount: number;
  /** Rang jusqu'auquel la page de résultats a été lue (100 = toutes les pages demandées) ; null = aucune ligne lue. */
  depthRead: number | null;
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

function resolvedOrganicCountOf(parsed: ParsedSerp): number {
  return parsed.resolvedOrganicCount ?? parsed.organic.filter((o) => isValidResolvedDomain(o.domain)).length;
}

/**
 * Profondeur lue : 100 quand DataForSEO dit avoir lu toutes les pages demandées, sinon le plus grand rang organique rendu. Une réponse
 * partielle (40106), même longue, ou une page très courte n'est jamais comptée comme complète, quoi qu'annonce `pages_count`.
 */
export function depthReadOf(parsed: ParsedSerp): number | null {
  const maxRank = parsed.organic.reduce((max, o) => Math.max(max, o.rank), 0);
  if (maxRank <= 0) return null;
  const allPages = parsed.pagesCount !== undefined && parsed.pagesCount >= RANK_DEPTH / RESULTS_PER_PAGE;
  if (parsed.statusCode === DATAFORSEO_PARTIAL_RESULTS_CODE) return Math.min(maxRank, FULL_DEPTH_READ - 1);
  if (allPages && maxRank >= COMPLETE_MIN_DEPTH) return RANK_DEPTH;
  return Math.min(maxRank, RANK_DEPTH);
}

function gotoStatsOf(parsed: ParsedSerp): { gotoCount: number; gotoRatio: number } {
  const gotoCount = parsed.gotoCount ?? parsed.organic.filter((o) => isGoogleGotoUrl(o.url) && !isValidResolvedDomain(o.domain)).length;
  const gotoRatio = parsed.gotoRatio ?? (parsed.organic.length > 0 ? gotoCount / parsed.organic.length : 0);
  return { gotoCount, gotoRatio };
}

export function buildRankData(parsed: ParsedSerp, site: RankSite, taskId: string, fallbackLanguage: string): RankCheckData {
  const own = ownRankInScope(parsed, site);
  const ownUrls = ownUrlsInScope(parsed.organic, site.domain, { scope: site.scope, scopeValue: site.scopeValue });
  return {
    position: own ? own.rank : null,
    url: own ? cleanRankedUrl(own.url) : null,
    ownUrls: JSON.stringify(ownUrls),
    organicCount: resolvedOrganicCountOf(parsed),
    depthRead: depthReadOf(parsed),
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
// Classification qualité d'une réponse SERP (OK / ERREUR / SUSPECT)
// ─────────────────────────────────────────────────────────────

export interface BurstContext {
  /** Nombre de mots-clés (ce relevé compris s'il est null) passés de classé la semaine précédente à `null` cette semaine. */
  droppedToNullCount: number;
  /** Nombre de mots-clés classés (`status = OK, position != null`) la semaine précédente pour le même `(siteId, device)`. */
  previousRankedCount: number;
}

export interface ClassifySerpInput {
  parsed: ParsedSerp;
  /** Position trouvée pour le site (1..100 ou null). */
  position: number | null;
  /** URL propre trouvée pour le site (null si absent ou `google.com/goto` non résolu). */
  url: string | null;
  /** Dernier relevé `OK` récent (≤ 14 j) du même `(keywordId, device, locationCode)`. */
  previousOk?: {
    position: number | null;
    checkedAt?: Date | null;
    weekStart?: IsoDay | null;
  } | null;
  /** Horloge de référence pour l'âge du relevé précédent et `confirmedAt`. Défaut : `parsed.checkedAt`. */
  now?: Date;
  /** Mot-clé prioritaire (seuil Top 50 → `null` au lieu de Top 20 → `null`). */
  isPriority?: boolean;
  /** Contexte d'effet « salve » pour le même `(siteId, device, weekStart)`. */
  burst?: BurstContext | null;
  /** Vrai si ce relevé sert de confirmation : tâche `:cf`, ou relevé à la demande fait après un relevé `SUSPECT`. */
  isConfirmation?: boolean;
  /** Code API explicite (par défaut `parsed.statusCode`). */
  apiStatusCode?: number | null;
}

export interface SerpClassification {
  status: RankCheckStatus;
  statusReason: RankStatusReason | null;
  organicCount: number;
  depthRead: number | null;
  gotoCount: number;
  gotoRatio: number;
  confirmStatus: RankConfirmStatus;
  confirmedAt: Date | null;
}

/** Vrai si le nombre de mots-clés passés simultanément à `null` caractérise un effet « salve ». */
export function isBurstDrop(droppedToNullCount: number, previousRankedCount: number): boolean {
  if (droppedToNullCount >= BURST_DROP_MIN_KEYWORDS) return true;
  if (droppedToNullCount >= 2 && previousRankedCount > 0 && droppedToNullCount / previousRankedCount >= BURST_DROP_MIN_RATIO) {
    return true;
  }
  return false;
}

function recentPreviousOkPosition(previousOk: ClassifySerpInput["previousOk"], refNow: Date): number | null {
  if (!previousOk || previousOk.position === null || !Number.isFinite(previousOk.position)) return null;
  const maxAgeMs = SUSPECT_RECENT_WINDOW_DAYS * 86_400_000;
  // De semaine à semaine quand elle est connue : l'heure du passage ne décide pas si un relevé d'il y a deux semaines compte.
  const prevWeek = previousOk.weekStart ?? (previousOk.checkedAt ? weekStartOf(previousOk.checkedAt) : null);
  if (prevWeek) {
    const prevMs = new Date(`${prevWeek}T00:00:00Z`).getTime();
    const refMs = new Date(`${weekStartOf(refNow)}T00:00:00Z`).getTime();
    if (Number.isFinite(prevMs) && Number.isFinite(refMs) && refMs - prevMs > maxAgeMs) return null;
  }
  return previousOk.position;
}

/**
 * Classifie un relevé SERP en `OK`, `ERREUR` ou `SUSPECT`, et détermine son état initial de confirmation (`confirmStatus`).
 * Pure : aucun accès base ni réseau.
 */
export function classifySerpCheck(input: ClassifySerpInput): SerpClassification {
  const { parsed, position, isConfirmation = false } = input;
  const cleanUrl = cleanRankedUrl(input.url);
  const refNow = input.now ?? parsed.checkedAt;
  const organicCount = resolvedOrganicCountOf(parsed);
  const { gotoCount, gotoRatio } = gotoStatsOf(parsed);
  const apiCode = input.apiStatusCode ?? parsed.statusCode ?? null;
  const prevPos = recentPreviousOkPosition(input.previousOk, refNow);
  const hasCleanOwnRank = position !== null && cleanUrl !== null;

  const depthRead = depthReadOf(parsed);
  const fullDepth = isFullDepth(depthRead);

  const base = { organicCount, depthRead, gotoCount, gotoRatio };

  // 1. ERREUR : réponse vide, 40102, trop de redirections google.com/goto non résolues, ou SERP dégradée (< 10 organiques sans rang propre)
  if (apiCode === DATAFORSEO_NO_SEARCH_RESULTS_CODE) {
    const eligibleRetry = !isConfirmation && prevPos !== null && prevPos <= SUSPECT_TOP_POSITION_MAX;
    return {
      ...base,
      status: "ERREUR",
      statusReason: "no_results_40102",
      confirmStatus: isConfirmation ? "EXPIRED" : eligibleRetry ? "PENDING" : "NONE",
      confirmedAt: null,
    };
  }
  if (parsed.organic.length === 0) {
    return {
      ...base,
      status: "ERREUR",
      statusReason: "empty_serp",
      confirmStatus: isConfirmation ? "EXPIRED" : "PENDING",
      confirmedAt: null,
    };
  }
  if (gotoRatio > SERP_MAX_GOTO_RATIO && !hasCleanOwnRank) {
    return {
      ...base,
      status: "ERREUR",
      statusReason: "goto_unresolved",
      confirmStatus: isConfirmation ? "EXPIRED" : "PENDING",
      confirmedAt: null,
    };
  }
  if (organicCount < SERP_MIN_RESOLVED_ORGANIC && !hasCleanOwnRank) {
    return {
      ...base,
      status: "ERREUR",
      statusReason: "degraded_serp",
      confirmStatus: isConfirmation ? "EXPIRED" : "PENDING",
      confirmedAt: null,
    };
  }

  // 2. Confirmation saine : convergence terminale vers OK / CONFIRMED (jamais de boucle SUSPECT). Une absence dans une page lue
  //    en partie ne confirme rien.
  if (isConfirmation) {
    if (position === null && !fullDepth) {
      return { ...base, status: "SUSPECT", statusReason: "truncated_serp", confirmStatus: "EXPIRED", confirmedAt: null };
    }
    return {
      ...base,
      status: "OK",
      statusReason: position === null ? "confirmed_null" : null,
      confirmStatus: "CONFIRMED",
      confirmedAt: refNow,
    };
  }

  // 3. SUSPECT : chute brutale ou effet « salve » sur SERP formellement saine
  if (position === null) {
    // Absent d'une page lue jusqu'au rang 18 : cela ne dit rien d'un site qui était 35e, et une confirmation n'apprendrait rien.
    const informative = fullDepth || (prevPos !== null && prevPos <= depthRead!);
    const worthConfirming = prevPos === null || prevPos <= CONFIRM_PREVIOUS_POSITION_MAX || input.isPriority === true;
    const burst = input.burst != null && isBurstDrop(input.burst.droppedToNullCount, input.burst.previousRankedCount) && worthConfirming;
    const sudden =
      prevPos !== null && (prevPos <= SUSPECT_TOP_POSITION_MAX || (input.isPriority === true && prevPos <= SUSPECT_PRIORITY_POSITION_MAX));
    if (informative && (burst || sudden)) {
      return {
        ...base,
        status: "SUSPECT",
        statusReason: !fullDepth ? "truncated_serp" : burst ? "burst_drop" : "sudden_drop",
        confirmStatus: "PENDING",
        confirmedAt: null,
      };
    }
    if (!fullDepth) return { ...base, status: "OK", statusReason: "truncated_serp", confirmStatus: "NONE", confirmedAt: null };
  } else if (prevPos !== null && position - prevPos > SUSPECT_DROP_PLACES_THRESHOLD) {
    return {
      ...base,
      status: "SUSPECT",
      statusReason: "sudden_drop",
      confirmStatus: "PENDING",
      confirmedAt: null,
    };
  }

  // 4. OK
  return {
    ...base,
    status: "OK",
    statusReason: null,
    confirmStatus: "NONE",
    confirmedAt: null,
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
