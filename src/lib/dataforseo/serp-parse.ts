import type { RankDevice, RankResult, SerpFeature } from "@/lib/seo/rank-types";
import { estTypeBlocSerp, type TypeBlocSerp } from "@/lib/seo/serp-historique/types";
import { hostMatchesDomain, isGoogleGotoUrl, isGoogleHost, isValidResolvedDomain, resolveOrganicLink } from "./domain";
import { DATAFORSEO_NO_SEARCH_RESULTS_CODE, DATAFORSEO_PARTIAL_RESULTS_CODE } from "./errors";
import { asArray, asRecord, num, str } from "./util";

/** Lecture d'une réponse SERP « advanced » de DataForSEO, défensive : jamais d'exception de parsing. */

export interface ParsedOrganic {
  /** Position naturelle (rank_group). */
  rank: number;
  absoluteRank: number | null;
  /** Minuscules, sans « www. ». */
  domain: string;
  url: string | null;
  title: string | null;
  /** Extrait affiché par Google (espaces normalisés, 1000 caractères au plus) ; absent s'il n'y a pas de texte. */
  description?: string;
}

/** Un bloc non organique de la page (hors résultats naturels), pour le top 10 enregistré. */
export interface ParsedBlock {
  type: TypeBlocSerp;
  absoluteRank: number | null;
  /** Domaines des enfants du bloc, normalisés et dédoublonnés. */
  domains: string[];
}

export interface ParsedSerp {
  taskId: string;
  keyword: string;
  locationCode: number;
  languageCode: string;
  device: RankDevice;
  checkedAt: Date;
  /** 100 résultats naturels au plus, triés par rang. */
  organic: ParsedOrganic[];
  features: SerpFeature[];
  featureDomains: Partial<Record<SerpFeature, string[]>>;
  totalResults?: number;
  /** Questions « Autres questions posées » vues sur la page (texte seul, dédoublonnées, 20 au plus) ; absent s'il n'y en a pas. */
  paaQuestions?: string[];
  /** Blocs non organiques reconnus, dans l'ordre de la réponse ; absent s'il n'y en a pas. N'influence jamais `features`. */
  blocks?: ParsedBlock[];
  /** Nombre d'items organiques résolus avec un domaine TLD valide hors Google. */
  resolvedOrganicCount?: number;
  /** Nombre d'items organiques dont le site est inconnu : URL brute `google.com/goto` non résolue ET domaine introuvable. */
  gotoCount?: number;
  /** Ratio `gotoCount / organic.length` (0 si `organic.length === 0`). */
  gotoRatio?: number;
  /** Code d'état de tâche DataForSEO particulier lorsqu'il est signalé : 40102 « No Search Results », 40106 « résultats partiels ». */
  statusCode?: number;
  /** Nombre de pages de résultats réellement lues par DataForSEO (`pages_count`) ; absent si la réponse ne le dit pas. */
  pagesCount?: number;
}

const MAX_DESCRIPTION = 1000;

const MAX_ORGANIC = 100;
const TOP_WITH_URL = 10;
/** Bornes des questions « Autres questions posées » conservées par relevé. */
export const MAX_PAA_QUESTIONS = 20;
export const MAX_PAA_QUESTION_LENGTH = 300;

/** Types d'éléments bruts de DataForSEO -> éléments suivis. Les autres types sont ignorés. */
const FEATURE_BY_TYPE: Record<string, SerpFeature> = {
  ai_overview: "ai_overview",
  featured_snippet: "featured_snippet",
  local_pack: "local_pack",
  people_also_ask: "people_also_ask",
  knowledge_graph: "knowledge_graph",
  images: "images",
  video: "video",
  video_carousel: "video",
};

/** Clés d'éléments enfants parcourues pour trouver les domaines occupant un élément. */
const CHILD_KEYS = ["items", "expanded_element", "references", "sources"];

function collectDomains(node: unknown, into: Set<string>, depth = 0): void {
  const rec = asRecord(node);
  if (!rec || depth > 4) return;
  const resolved = resolveOrganicLink({
    url: str(rec.url) ?? str(rec.source_url),
    domain: str(rec.domain),
    breadcrumb: str(rec.breadcrumb),
    websiteName: str(rec.website_name),
  });
  if (resolved.domain) into.add(resolved.domain);
  for (const key of CHILD_KEYS) for (const child of asArray(rec[key])) collectDomains(child, into, depth + 1);
}

/**
 * Questions d'un élément `people_also_ask` : le texte est dans `title` (ou `question`) de chaque sous-élément. Lecture défensive :
 * éléments sans texte ignorés, espaces normalisés, longueur bornée, doublons (sans tenir compte de la casse) retirés.
 */
export function extractPaaQuestions(node: unknown, into: string[] = [], seen: Set<string> = new Set()): string[] {
  const rec = asRecord(node);
  if (!rec) return into;
  for (const child of asArray(rec.items)) {
    if (into.length >= MAX_PAA_QUESTIONS) break;
    const el = asRecord(child);
    if (!el) continue;
    const raw = str(el.title) ?? str(el.question);
    if (!raw) continue;
    const text = raw.replace(/\s+/g, " ").trim().slice(0, MAX_PAA_QUESTION_LENGTH).trim();
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    into.push(text);
  }
  return into;
}

/** Date « 2026-10-21 10:00:00 +00:00 » -> Date ; null si illisible. */
function parseDatetime(value: unknown): Date | null {
  const s = str(value);
  if (!s) return null;
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})?$/.exec(s.trim());
  const iso = m ? `${m[1]}T${m[2]}${m[3] ? (m[3] === "Z" ? "Z" : m[3].replace(/^([+-]\d{2})(\d{2})$/, "$1:$2")) : "Z"}` : s;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Lit une tâche `task_get/advanced` (objet de `tasks[]`). `fallbackNow` sert de date de relevé si la réponse n'en donne pas.
 */
export function parseSerpTask(task: unknown, fallbackNow: Date): ParsedSerp | null {
  const t = asRecord(task);
  if (!t) return null;
  const result = asRecord(asArray(t.result)[0]);
  if (!result) return null;
  const data = asRecord(t.data);

  const organicRows: Array<{ entry: ParsedOrganic; unresolvedGoto: boolean }> = [];
  const features = new Set<SerpFeature>();
  const domainsByFeature = new Map<SerpFeature, Set<string>>();
  const paaQuestions: string[] = [];
  const paaSeen = new Set<string>();
  const blocks: ParsedBlock[] = [];

  for (const raw of asArray(result.items)) {
    const item = asRecord(raw);
    if (!item) continue;
    const type = str(item.type);
    if (!type) continue;
    if (type === "organic") {
      const rank = num(item.rank_group);
      if (rank === null) continue;
      const rawUrl = str(item.url);
      const rawTitle = str(item.title);
      const { url, domain } = resolveOrganicLink({
        url: rawUrl,
        domain: str(item.domain),
        breadcrumb: str(item.breadcrumb),
        websiteName: str(item.website_name),
        title: rawTitle,
      });
      const cleanUrl = sanitizeRankedUrl(url);
      const entry: ParsedOrganic = { rank, absoluteRank: num(item.rank_absolute), domain, url: cleanUrl, title: rawTitle };
      const description = (str(item.description) ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_DESCRIPTION).trim();
      if (description) entry.description = description;
      organicRows.push({ entry, unresolvedGoto: cleanUrl === null && isGoogleGotoUrl(rawUrl) && !isValidResolvedDomain(domain) });
      continue;
    }
    const feature = FEATURE_BY_TYPE[type];
    const blockType: string = feature ?? type;
    if (estTypeBlocSerp(blockType)) {
      const blockDomains = new Set<string>();
      collectDomains(item, blockDomains);
      blocks.push({ type: blockType, absoluteRank: num(item.rank_absolute), domains: [...blockDomains] });
    }
    if (!feature) continue;
    features.add(feature);
    const set = domainsByFeature.get(feature) ?? new Set<string>();
    collectDomains(item, set);
    domainsByFeature.set(feature, set);
    if (type === "people_also_ask") extractPaaQuestions(item, paaQuestions, paaSeen);
  }

  organicRows.sort((a, b) => a.entry.rank - b.entry.rank || (a.entry.absoluteRank ?? 0) - (b.entry.absoluteRank ?? 0));
  const sliced = organicRows.slice(0, MAX_ORGANIC);
  const organic = sliced.map((r) => r.entry);
  const resolvedOrganicCount = organic.filter((o) => isValidResolvedDomain(o.domain)).length;
  const gotoCount = sliced.filter((r) => r.unresolvedGoto).length;
  const gotoRatio = organic.length > 0 ? gotoCount / organic.length : 0;

  const featureDomains: Partial<Record<SerpFeature, string[]>> = {};
  for (const [feature, set] of domainsByFeature) if (set.size > 0) featureDomains[feature] = [...set];

  const device = (str(data?.device) ?? "desktop").toLowerCase() === "mobile" ? "mobile" : "desktop";
  const total = num(result.se_results_count);
  const apiStatusCode = num(t.status_code);
  const parsed: ParsedSerp = {
    taskId: str(t.id) ?? "",
    keyword: str(result.keyword) ?? str(data?.keyword) ?? "",
    locationCode: num(result.location_code) ?? num(data?.location_code) ?? 0,
    languageCode: str(result.language_code) ?? str(data?.language_code) ?? "",
    device,
    checkedAt: parseDatetime(result.datetime) ?? fallbackNow,
    organic,
    features: [...features],
    featureDomains,
    resolvedOrganicCount,
    gotoCount,
    gotoRatio,
  };
  if (apiStatusCode === DATAFORSEO_NO_SEARCH_RESULTS_CODE || apiStatusCode === DATAFORSEO_PARTIAL_RESULTS_CODE) parsed.statusCode = apiStatusCode;
  const pagesCount = num(result.pages_count);
  if (pagesCount !== null) parsed.pagesCount = pagesCount;
  if (total !== null) parsed.totalResults = total;
  if (paaQuestions.length > 0) parsed.paaQuestions = paaQuestions;
  if (blocks.length > 0) parsed.blocks = blocks;
  return parsed;
}

/** URL classée exploitable : écarte toute redirection Google non déballée (ex. `google.com/goto?...`). */
function sanitizeRankedUrl(url: string | null): string | null {
  return url && !isGoogleRedirectUrl(url) ? url : null;
}

/** Redirection Google `/goto` ou `/url` seulement : les vraies pages google.* (sites.google.com…) sont conservées. */
function isGoogleRedirectUrl(url: string): boolean {
  try {
    const { hostname, pathname } = new URL(url);
    return isGoogleHost(hostname) && /^\/(?:goto|url)(?:\/|$)/i.test(pathname);
  } catch {
    return isGoogleHost(url); // URL illisible : écartée si elle désigne Google, comme auparavant
  }
}

/** Premier résultat naturel du site (domaine ou sous-domaine) : rang et URL ; null si absent du top 100. */
export function findOwnRank(parsed: ParsedSerp, siteDomain: string): { rank: number; url: string | null } | null {
  for (const o of parsed.organic) {
    if (hostMatchesDomain(o.domain, siteDomain)) return { rank: o.rank, url: sanitizeRankedUrl(o.url) };
  }
  return null;
}

/** Éléments de la page de résultats occupés par le site. */
export function ownedFeatures(parsed: ParsedSerp, siteDomain: string): SerpFeature[] {
  return parsed.features.filter((f) => (parsed.featureDomains[f] ?? []).some((d) => hostMatchesDomain(d, siteDomain)));
}

/** Résultats compacts pour SeoRankCheck.results ; URL conservée pour le top 10 seulement (jamais `google.com/goto`). */
export function toRankResults(parsed: ParsedSerp): RankResult[] {
  const out: RankResult[] = [];
  for (const o of parsed.organic) {
    if (!o.domain) continue;
    const cleanUrl = sanitizeRankedUrl(o.url);
    out.push(o.rank <= TOP_WITH_URL && cleanUrl ? [o.rank, o.domain, cleanUrl] : [o.rank, o.domain]);
  }
  return out;
}
