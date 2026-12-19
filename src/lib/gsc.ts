import { JWT } from "google-auth-library";
import { getEnv } from "@/lib/env";
import { HttpError } from "@/lib/http";
import { createTtlCache } from "@/lib/ttl-cache";
import {
  attachPrevious,
  matchProperty,
  searchWindow,
  type GscProperty,
  type KeywordDto,
  type SearchDto,
  type SearchRange,
  type SearchTotals,
  type SearchUnavailableDto,
} from "@/lib/search";

/**
 * Client Google Search Console — lecture seule, côté serveur, avec un COMPTE DE SERVICE (pas de fenêtre de connexion,
 * pas de jeton qui expire : on ajoute simplement son adresse comme utilisateur de chaque propriété dans Search Console).
 */

const SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
const BASE = "https://www.googleapis.com/webmasters/v3";
const TIMEOUT_MS = 20_000;
const QUERY_ROWS = 50;
/** Pour retrouver la position précédente d'un mot-clé on lit large (le maximum de l'API est 25 000). */
const PREVIOUS_ROWS = 1000;

export interface GscCredentials {
  clientEmail: string;
  privateKey: string;
}

/** Lit la clé du compte de service : le JSON tel quel, ou son encodage base64 (une seule ligne, pratique dans un .env). */
export function parseCredentials(raw: string | undefined): GscCredentials | null {
  const text = raw?.trim();
  if (!text) return null;
  const unreadable = new HttpError(500, "GSC_CREDENTIALS est illisible : collez la clé JSON du compte de service Google (ou son encodage base64).");
  let json: { client_email?: unknown; private_key?: unknown };
  try {
    json = JSON.parse(text.startsWith("{") ? text : Buffer.from(text, "base64").toString("utf8"));
  } catch {
    throw unreadable;
  }
  if (typeof json.client_email !== "string" || typeof json.private_key !== "string") throw unreadable;
  // Une clé collée dans un .env garde parfois des « \n » littéraux au lieu de vrais retours à la ligne.
  return { clientEmail: json.client_email, privateKey: json.private_key.replace(/\\n/g, "\n") };
}

/** Ce que Google a répondu, en français et avec la marche à suivre. Jamais la clé ni la réponse brute. */
export function explainGoogleError(err: unknown, serviceAccount: string): string {
  const e = err as { code?: number | string; status?: number; message?: string; response?: { status?: number; data?: { error?: { message?: string; status?: string; errors?: { reason?: string }[] } | string } } };
  const status = Number(e?.response?.status ?? e?.status ?? e?.code);
  const data = e?.response?.data;
  const detail = typeof data === "object" && data ? data.error : undefined;
  const reason = typeof detail === "object" && detail ? `${detail.errors?.[0]?.reason ?? ""} ${detail.status ?? ""} ${detail.message ?? ""}` : "";
  const text = `${e?.message ?? ""} ${typeof data === "string" ? data : ""}`;

  if (/invalid_grant|invalid_client|invalid jwt|unauthorized_client|error:0[0-9a-f]+:|asn1|pem/i.test(text) || status === 401) {
    return "Google a refusé la clé du compte de service (clé supprimée, illisible, ou horloge du serveur décalée). Créez une nouvelle clé JSON et mettez-la dans GSC_CREDENTIALS.";
  }
  if (status === 403 && /accessnotconfigured|service_disabled|has not been used|is disabled/i.test(reason)) {
    return "L'API « Google Search Console » n'est pas activée dans le projet Google Cloud du compte de service : APIs et services → Bibliothèque → Google Search Console API → Activer.";
  }
  if (status === 403) {
    return `Google refuse l'accès à cette propriété : dans Search Console, Paramètres → Utilisateurs et autorisations, ajoutez ${serviceAccount} (accès « Restreint » suffit).`;
  }
  if (status === 429 || /quota|rate ?limit/i.test(reason)) return "Google limite le nombre de requêtes : réessayez dans une minute.";
  if (!Number.isFinite(status) && /enotfound|etimedout|econnrefused|econnreset|network|timeout|socket/i.test(`${e?.code ?? ""} ${text}`)) {
    return "Google est injoignable depuis le serveur (réseau coupé ou délai dépassé).";
  }
  return `Google a répondu une erreur${Number.isFinite(status) ? ` (HTTP ${status})` : ""}.`;
}

/**
 * Google refuse-t-il cette propriété précisément : accès non accordé (403) ou propriété inconnue (404) ?
 * Un 403 de quota ou d'API désactivée n'en est pas un : il touche toutes les propriétés et peut passer.
 */
function isPropertyRefusal(err: unknown): boolean {
  const e = err as { code?: number | string; status?: number; response?: { status?: number; data?: { error?: { message?: string; status?: string; errors?: { reason?: string }[] } | string } | string } };
  const status = Number(e?.response?.status ?? e?.status ?? e?.code);
  if (status === 404) return true;
  if (status !== 403) return false;
  const data = e?.response?.data;
  const detail = typeof data === "object" && data ? data.error : undefined;
  const reason = typeof detail === "object" && detail ? `${detail.errors?.[0]?.reason ?? ""} ${detail.status ?? ""} ${detail.message ?? ""}` : "";
  return !/quota|rate ?limit|limit ?exceeded|accessnotconfigured|service_disabled|has not been used|is disabled/i.test(reason);
}

/**
 * Google refuse l'accès à la propriété ou ne la connaît pas (voir `isPropertyRefusal`). À distinguer d'une panne passagère :
 * réessayer n'y change rien. Reste une `HttpError` 502 avec le même message : rien ne change pour qui ne la distingue pas.
 */
export class GscPropertyUnavailableError extends HttpError {
  constructor(message: string) {
    super(502, message);
  }
}

export type GscTransport = (method: "GET" | "POST", url: string, body?: unknown) => Promise<unknown>;

export interface GscClient {
  serviceAccount: string;
  request<T>(method: "GET" | "POST", url: string, body?: unknown): Promise<T>;
}

export function createGscClient(creds: GscCredentials, transport?: GscTransport): GscClient {
  const send: GscTransport =
    transport ??
    (() => {
      const jwt = new JWT({ email: creds.clientEmail, key: creds.privateKey, scopes: [SCOPE] });
      return async (method, url, body) => (await jwt.request({ url, method, data: body, timeout: TIMEOUT_MS })).data;
    })();

  return {
    serviceAccount: creds.clientEmail,
    async request<T>(method: "GET" | "POST", url: string, body?: unknown): Promise<T> {
      try {
        return (await send(method, url, body)) as T;
      } catch (err) {
        console.error("[gsc]", (err as Error)?.message ?? err); // détail technique dans les logs serveur seulement
        const message = explainGoogleError(err, creds.clientEmail);
        throw isPropertyRefusal(err) ? new GscPropertyUnavailableError(message) : new HttpError(502, message);
      }
    },
  };
}

// ─────────────────────────────────────────────────────────────
// Lectures
// ─────────────────────────────────────────────────────────────

interface ApiRow extends Partial<SearchTotals> {
  keys?: string[];
}

const totalsOf = (row: ApiRow | undefined): SearchTotals => ({
  clicks: row?.clicks ?? 0,
  impressions: row?.impressions ?? 0,
  ctr: row?.ctr ?? 0,
  position: row?.position ?? 0,
});

export async function listProperties(client: GscClient): Promise<GscProperty[]> {
  const res = await client.request<{ siteEntry?: GscProperty[] }>("GET", `${BASE}/sites`);
  return res.siteEntry ?? [];
}

async function analytics(client: GscClient, property: string, body: Record<string, unknown>): Promise<ApiRow[]> {
  const res = await client.request<{ rows?: ApiRow[] }>("POST", `${BASE}/sites/${encodeURIComponent(property)}/searchAnalytics/query`, body);
  return res.rows ?? [];
}

const keyed = (rows: ApiRow[]): (SearchTotals & { key: string })[] => rows.map((r) => ({ key: r.keys?.[0] ?? "", ...totalsOf(r) }));

type Resolution = { property: string } | SearchUnavailableDto;

/** Quelle propriété Search Console correspond à ce domaine ? Sinon, de quoi expliquer quoi faire. */
async function resolveProperty(client: GscClient, domain: string, cache: ReturnType<typeof createTtlCache>): Promise<Resolution> {
  const unavailable = (status: SearchUnavailableDto["status"], visible: string[]): SearchUnavailableDto => ({ configured: true, status, serviceAccount: client.serviceAccount, domain, visibleProperties: visible });
  if (!domain.trim()) return unavailable("no-domain", []);
  const properties = await cache.get("properties", PROPERTIES_TTL_MS, () => listProperties(client));
  const property = matchProperty(properties, domain);
  return property ? { property } : unavailable("no-property", properties.map((p) => p.siteUrl));
}

export async function siteSearch(client: GscClient, domain: string, range: SearchRange, now: number, cache = defaultCache): Promise<SearchDto | SearchUnavailableDto> {
  const resolved = await resolveProperty(client, domain, cache);
  if (!("property" in resolved)) return resolved;
  const { property } = resolved;
  const w = searchWindow(range, now);

  return cache.get(`search:${property}:${range}:${w.end}`, DATA_TTL_MS, async () => {
    const period = { startDate: w.start, endDate: w.end };
    const before = { startDate: w.prevStart, endDate: w.prevEnd };
    const [totals, previous, queries, queriesBefore, pages, pagesBefore] = await Promise.all([
      analytics(client, property, period),
      analytics(client, property, before),
      analytics(client, property, { ...period, dimensions: ["query"], rowLimit: QUERY_ROWS }),
      analytics(client, property, { ...before, dimensions: ["query"], rowLimit: PREVIOUS_ROWS }),
      analytics(client, property, { ...period, dimensions: ["page"], rowLimit: QUERY_ROWS }),
      analytics(client, property, { ...before, dimensions: ["page"], rowLimit: PREVIOUS_ROWS }),
    ]);
    const dto: SearchDto = {
      configured: true,
      status: "ok",
      property,
      range,
      period: { start: w.start, end: w.end },
      previousPeriod: { start: w.prevStart, end: w.prevEnd },
      totals: totalsOf(totals[0]),
      previous: totalsOf(previous[0]),
      queries: attachPrevious(keyed(queries), keyed(queriesBefore)),
      pages: attachPrevious(keyed(pages), keyed(pagesBefore)),
      fetchedAt: new Date().toISOString(),
    };
    return dto;
  });
}

/** Évolution jour par jour d'UN mot-clé (position moyenne, clics, impressions). Les jours sans affichage n'ont pas de point. */
export async function keywordHistory(client: GscClient, domain: string, query: string, range: SearchRange, now: number, cache = defaultCache): Promise<KeywordDto | SearchUnavailableDto> {
  const resolved = await resolveProperty(client, domain, cache);
  if (!("property" in resolved)) return resolved;
  const w = searchWindow(range, now);
  return cache.get(`keyword:${resolved.property}:${range}:${w.end}:${query}`, DATA_TTL_MS, async () => {
    const rows = await analytics(client, resolved.property, {
      startDate: w.start,
      endDate: w.end,
      dimensions: ["date"],
      dimensionFilterGroups: [{ groupType: "and", filters: [{ dimension: "query", operator: "equals", expression: query }] }],
      rowLimit: w.days,
    });
    const points = keyed(rows)
      .map((r) => ({ date: r.key, clicks: r.clicks, impressions: r.impressions, position: r.position }))
      .sort((a, b) => a.date.localeCompare(b.date));
    return { query, range, period: { start: w.start, end: w.end }, points } satisfies KeywordDto;
  });
}

export interface SeoSearchData {
  property: string;
  period: { start: string; end: string };
  previousPeriod: { start: string; end: string };
  totals: SearchTotals;
  previous: SearchTotals;
  queries: (SearchTotals & { key: string })[];
  queriesBefore: (SearchTotals & { key: string })[];
  pages: (SearchTotals & { key: string })[];
  pagesBefore: (SearchTotals & { key: string })[];
  /** Couples mot-clé × page : quelle page porte quel mot-clé. */
  pairs: (SearchTotals & { query: string; page: string })[];
  pairsBefore: (SearchTotals & { query: string; page: string })[];
}

/** Lecture large pour l'agent SEO : bien plus de lignes que l'écran, et les couples mot-clé × page. Pas de cache (rare). */
export async function seoSearchData(client: GscClient, domain: string, range: SearchRange, now: number, cache = defaultCache): Promise<SeoSearchData | SearchUnavailableDto> {
  const resolved = await resolveProperty(client, domain, cache);
  if (!("property" in resolved)) return resolved;
  const { property } = resolved;
  const w = searchWindow(range, now);
  const period = { startDate: w.start, endDate: w.end };
  const before = { startDate: w.prevStart, endDate: w.prevEnd };
  const pairsOf = (rows: ApiRow[]) => rows.map((r) => ({ query: r.keys?.[0] ?? "", page: r.keys?.[1] ?? "", ...totalsOf(r) }));
  const [totals, previous, queries, queriesBefore, pages, pagesBefore, pairs, pairsBefore] = await Promise.all([
    analytics(client, property, period),
    analytics(client, property, before),
    analytics(client, property, { ...period, dimensions: ["query"], rowLimit: 500 }),
    analytics(client, property, { ...before, dimensions: ["query"], rowLimit: PREVIOUS_ROWS }),
    analytics(client, property, { ...period, dimensions: ["page"], rowLimit: 200 }),
    analytics(client, property, { ...before, dimensions: ["page"], rowLimit: PREVIOUS_ROWS }),
    analytics(client, property, { ...period, dimensions: ["query", "page"], rowLimit: 2000 }),
    analytics(client, property, { ...before, dimensions: ["query", "page"], rowLimit: 2000 }),
  ]);
  return {
    property,
    period: { start: w.start, end: w.end },
    previousPeriod: { start: w.prevStart, end: w.prevEnd },
    totals: totalsOf(totals[0]),
    previous: totalsOf(previous[0]),
    queries: keyed(queries),
    queriesBefore: keyed(queriesBefore),
    pages: keyed(pages),
    pagesBefore: keyed(pagesBefore),
    pairs: pairsOf(pairs),
    pairsBefore: pairsOf(pairsBefore),
  };
}

// ─────────────────────────────────────────────────────────────
// Lecture paginée pour l'import quotidien (module SEO)
// ─────────────────────────────────────────────────────────────

/** Maximum de lignes par réponse de l'API searchAnalytics. */
export const GSC_PAGE_SIZE = 25_000;
/** Garde-fou : jamais plus de pages que cela pour une seule lecture (5 millions de lignes). */
const MAX_PAGES = 200;

export interface GscAnalyticsRow {
  keys: string[];
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface GscAnalyticsQuery {
  /** AAAA-MM-JJ, jour Search Console (fuseau du Pacifique). */
  startDate: string;
  endDate: string;
  dimensions: string[];
  /** Taille d'une page (25 000 par défaut, le maximum de l'API) ; paramétrable pour les tests. */
  pageSize?: number;
  /** Type de recherche ; l'API prend « web » quand il est absent. */
  searchType?: string;
  /** « final » pour ne lire que des données définitives ; absent = comportement par défaut de l'API. */
  dataState?: "final" | "all";
  /** Appelé avant CHAQUE requête (pause de politesse pour les quotas). */
  beforeRequest?: () => Promise<void>;
  /** Plafond de pages (défaut 200) ; paramétrable pour les tests. */
  maxPages?: number;
}

/** Lit toutes les lignes d'une requête searchAnalytics, page après page (startRow += taille) tant qu'une page est pleine. */
export async function searchAnalyticsPaged(client: GscClient, property: string, query: GscAnalyticsQuery): Promise<GscAnalyticsRow[]> {
  const pageSize = Math.max(1, Math.floor(query.pageSize ?? GSC_PAGE_SIZE));
  const out: GscAnalyticsRow[] = [];
  const maxPages = Math.max(1, Math.floor(query.maxPages ?? MAX_PAGES));
  for (let page = 0; page < maxPages; page++) {
    await query.beforeRequest?.();
    const body: Record<string, unknown> = {
      startDate: query.startDate,
      endDate: query.endDate,
      dimensions: query.dimensions,
      rowLimit: pageSize,
      startRow: page * pageSize,
    };
    if (query.searchType) body.type = query.searchType;
    if (query.dataState) body.dataState = query.dataState;
    const rows = await analytics(client, property, body);
    for (const r of rows) out.push({ keys: r.keys ?? [], ...totalsOf(r) });
    if (rows.length < pageSize) return out;
  }
  // Plafond atteint avec une dernière page encore pleine : mieux vaut échouer que livrer des données tronquées.
  throw new HttpError(502, `Search Console renvoie plus de lignes que la limite de lecture (${maxPages} pages de ${pageSize} lignes) : réduisez la plage de dates demandée.`);
}

// ─────────────────────────────────────────────────────────────
// Point d'entrée des routes
// ─────────────────────────────────────────────────────────────

/** Les données ne changent qu'une fois par jour : 15 min suffisent ; les propriétés (ajout d'un site) un peu moins longtemps. */
const DATA_TTL_MS = 15 * 60_000;
const PROPERTIES_TTL_MS = 5 * 60_000;
const defaultCache = createTtlCache();

export function resetGscCache(): void {
  defaultCache.clear();
}

let shared: { key: string; client: GscClient } | null = null;

/** Client partagé ; null si GSC_CREDENTIALS n'est pas renseigné. Lève une erreur claire si la clé est illisible. */
export function sharedGscClient(): GscClient | null {
  const raw = getEnv().GSC_CREDENTIALS ?? "";
  const creds = parseCredentials(raw);
  if (!creds) return null;
  if (shared?.key !== raw) shared = { key: raw, client: createGscClient(creds) };
  return shared.client;
}
