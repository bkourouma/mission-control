/**
 * Relevé SERP direct (Google, résultats organiques, 10 premiers) pour construire un brief de contenu.
 *
 * Le client DataForSEO du dashboard n'expose que la file asynchrone : l'appel `POST /serp/google/organic/live/advanced`
 * est donc écrit ici, avec le même transport, le même compteur de dépense et le même plafond mensuel.
 * - plafond vérifié AVANT l'envoi (estimation = un relevé direct), coût réel (`tasks[0].cost`) enregistré APRÈS,
 *   l'estimation faute de coût dans la réponse ;
 * - résultat conservé 30 jours dans `SeoLabsCache` : un cache valable évite tout appel (et tout coût).
 *
 * Forme à confirmer au premier appel réel : la réponse est SUPPOSÉE d'après la documentation
 * (`result[0].items[]` avec `type: "organic"`, `rank_group`, `rank_absolute`, `url`, `domain`, `title`, `description`).
 * Si la forme réelle diffère, on corrige `parseSerpTop10`, jamais ailleurs.
 *
 * Forme à confirmer au premier appel réel (questions Google, lues dans la MÊME réponse, sans appel ni paramètre en plus) :
 * - `items[]` contient un élément `type: "people_also_ask"` dont `items[]` liste des `type: "people_also_ask_element"` avec `title` ;
 * - `items[]` contient un élément `type: "related_searches"` dont `items` est un tableau de chaînes (des objets avec `title` sont aussi acceptés).
 * Absents ou malformés : listes vides. Voir `parseSerpQuestions`.
 */
import { DEFAULT_MONTHLY_CAP_USD, loadCredentials, roundUsd, type EnvLike } from "@/lib/dataforseo/config";
import { resolveOrganicLink } from "@/lib/dataforseo/domain";
import { seDomainForLocationCode } from "@/lib/dataforseo/locations";
import {
  DataForSeoApiError,
  DataForSeoCapReachedError,
  DataForSeoNotConfiguredError,
  translateApiError,
  unexpectedResponseError,
} from "@/lib/dataforseo/errors";
import { createPrismaSpendLedger } from "@/lib/dataforseo/spend-prisma";
import { monthKey, type SpendLedger } from "@/lib/dataforseo/spend";
import { createFetchTransport, type Transport } from "@/lib/dataforseo/transport";
import { asArray, asRecord, num, str } from "@/lib/dataforseo/util";
import { HttpError } from "@/lib/http";
import { LABS_CACHE_KINDS, SERP_TOP10_LIVE_COST_USD, keywordCacheTarget } from "@/lib/seo/keywords-research/cost";
import { normalizeKeyword } from "@/lib/seo/keywords-research/types";
import { cleanQuestionText, questionKey } from "./brief-questions";
import { isLabsCacheFresh } from "@/lib/seo/rank-types";

export const SERP_TOP_SIZE = 10;
/** Nombre maximal de questions « Autres questions posées » et de recherches associées conservées (chacune). */
export const SERP_QUESTIONS_LIMIT = 10;
/** Nom du service dans le compteur de dépense DataForSEO. */
export const SERP_TOP10_SERVICE = "serp_live_top10";
const SERP_LIVE_PATH = "/serp/google/organic/live/advanced";
/** Distingue ce format de celui que la recherche de mots-clés range sous le même `kind`. */
const CACHE_TARGET_PARAMS = { format: "brief-top10" } as const;

export interface SerpTopRow {
  position: number;
  url: string;
  domain: string;
  title: string;
  description: string | null;
}

export interface SerpTop10Result {
  keyword: string;
  locationCode: number;
  languageCode: string;
  rows: SerpTopRow[];
  /** « Autres questions posées » de la page de résultats (10 au plus). Absent : relevé en cache d'avant cette lecture. */
  peopleAlsoAsk?: string[];
  /** Recherches associées de la page de résultats (10 au plus). Absent : voir `peopleAlsoAsk`. */
  relatedSearches?: string[];
  /** Date du relevé (ISO). */
  collectedAt: string;
  fromCache: boolean;
  /** Dollars dépensés par CET appel (0 si le cache était valable). */
  costUsd: number;
}

export interface SerpTopCache {
  get(target: string, locationCode: number, languageCode: string): Promise<{ payload: unknown; collectedAt: Date } | null>;
  put(target: string, locationCode: number, languageCode: string, entry: { payload: unknown; itemCount: number; collectedAt: Date }): Promise<void>;
}

export interface SerpTop10Deps {
  transport?: Transport;
  ledger?: SpendLedger;
  cache?: SerpTopCache;
  now?: () => Date;
  env?: EnvLike;
  monthlyCapUsd?: number;
}

/* -------------------------------------------------------------------------- */
/* Lecture de la réponse                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Résultat d'une tâche (`result[0]`) → les résultats organiques, 10 au plus, par rang croissant.
 * Les éléments qui ne sont pas « organic » ou dont l'adresse n'est pas http(s) sont ignorés.
 */
export function parseSerpTop10(result: unknown): SerpTopRow[] {
  const items = asArray(asRecord(result)?.items);
  const found: Array<{ rank: number; order: number; row: Omit<SerpTopRow, "position"> }> = [];
  items.forEach((raw, order) => {
    const item = asRecord(raw);
    if (!item || item.type !== "organic") return;
    const rawUrl = str(item.url);
    if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) return;
    const rawTitle = str(item.title);
    const { url, domain } = resolveOrganicLink({
      url: rawUrl,
      domain: str(item.domain),
      breadcrumb: str(item.breadcrumb),
      websiteName: str(item.website_name),
      title: rawTitle,
    });
    if (!url || !/^https?:\/\//i.test(url)) return;
    const rank = num(item.rank_group) ?? num(item.rank_absolute) ?? Number.MAX_SAFE_INTEGER;
    found.push({ rank, order, row: { url, domain, title: rawTitle ?? "", description: str(item.description) } });
  });
  found.sort((a, b) => a.rank - b.rank || a.order - b.order);
  return found.slice(0, SERP_TOP_SIZE).map((f, i) => ({ position: i + 1, ...f.row }));
}

export interface SerpQuestions {
  peopleAlsoAsk: string[];
  relatedSearches: string[];
}

/** Textes nettoyés (espaces, 300 caractères au plus), sans doublon (casse, accents, ponctuation finale), 10 au plus. */
function cleanTexts(raw: unknown[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of raw) {
    const text = cleanQuestionText(typeof value === "string" ? value : "");
    const key = questionKey(text);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= SERP_QUESTIONS_LIMIT) break;
  }
  return out;
}

/**
 * Résultat d'une tâche (`result[0]`) → « Autres questions posées » et recherches associées. Lecture défensive :
 * élément absent, forme inattendue ou texte vide donnent une liste vide, jamais une erreur.
 */
export function parseSerpQuestions(result: unknown): SerpQuestions {
  const paa: unknown[] = [];
  const related: unknown[] = [];
  for (const raw of asArray(asRecord(result)?.items)) {
    const item = asRecord(raw);
    if (!item) continue;
    if (item.type === "people_also_ask") {
      for (const sub of asArray(item.items)) {
        const el = asRecord(sub);
        if (el && (el.type === undefined || el.type === "people_also_ask_element")) paa.push(str(el.title));
      }
    } else if (item.type === "related_searches") {
      for (const sub of asArray(item.items)) related.push(typeof sub === "string" ? sub : str(asRecord(sub)?.title));
    }
  }
  return { peopleAlsoAsk: cleanTexts(paa), relatedSearches: cleanTexts(related) };
}

/* -------------------------------------------------------------------------- */
/* Caches                                                                      */
/* -------------------------------------------------------------------------- */

interface SeoLabsCacheRow {
  payload: string;
  collectedAt: Date;
}

/** Interface structurelle minimale du client Prisma (simulable dans les tests). */
export interface SerpCachePrismaLike {
  seoLabsCache: {
    findUnique(args: { where: { kind_target_locationCode_languageCode: { kind: string; target: string; locationCode: number; languageCode: string } } }): Promise<SeoLabsCacheRow | null>;
    upsert(args: {
      where: { kind_target_locationCode_languageCode: { kind: string; target: string; locationCode: number; languageCode: string } };
      create: { kind: string; target: string; locationCode: number; languageCode: string; payload: string; itemCount: number; collectedAt: Date };
      update: { payload: string; itemCount: number; collectedAt: Date };
    }): Promise<unknown>;
  };
}

/** Cache adossé à la table `SeoLabsCache` (client Prisma partagé importé à la première utilisation). */
export function createPrismaSerpTopCache(prisma?: SerpCachePrismaLike): SerpTopCache {
  let client = prisma;
  async function db(): Promise<SerpCachePrismaLike> {
    if (!client) client = (await import("@/lib/db")).prisma as unknown as SerpCachePrismaLike;
    return client;
  }
  const where = (target: string, locationCode: number, languageCode: string) => ({
    kind_target_locationCode_languageCode: { kind: LABS_CACHE_KINDS.serp, target, locationCode, languageCode },
  });
  return {
    async get(target, locationCode, languageCode) {
      const row = await (await db()).seoLabsCache.findUnique({ where: where(target, locationCode, languageCode) });
      if (!row) return null;
      try {
        return { payload: JSON.parse(row.payload) as unknown, collectedAt: row.collectedAt };
      } catch {
        return null; // charge utile illisible = absente
      }
    },
    async put(target, locationCode, languageCode, entry) {
      const payload = JSON.stringify(entry.payload);
      await (await db()).seoLabsCache.upsert({
        where: where(target, locationCode, languageCode),
        create: { kind: LABS_CACHE_KINDS.serp, target, locationCode, languageCode, payload, itemCount: entry.itemCount, collectedAt: entry.collectedAt },
        update: { payload, itemCount: entry.itemCount, collectedAt: entry.collectedAt },
      });
    },
  };
}

export interface MemorySerpTopCache extends SerpTopCache {
  readonly rows: Map<string, { payload: unknown; itemCount: number; collectedAt: Date }>;
}

/** Cache en mémoire (tests). La clé est « cible|lieu|langue ». */
export function createMemorySerpTopCache(): MemorySerpTopCache {
  const rows: MemorySerpTopCache["rows"] = new Map();
  const key = (target: string, locationCode: number, languageCode: string) => `${target}|${locationCode}|${languageCode}`;
  return {
    rows,
    async get(target, locationCode, languageCode) {
      const row = rows.get(key(target, locationCode, languageCode));
      return row ? { payload: row.payload, collectedAt: row.collectedAt } : null;
    },
    async put(target, locationCode, languageCode, entry) {
      rows.set(key(target, locationCode, languageCode), { payload: entry.payload, itemCount: entry.itemCount, collectedAt: entry.collectedAt });
    },
  };
}

/** Liste de textes d'une charge utile ; absente ou illisible (entrée antérieure) : liste vide. */
function textsFromPayload(value: unknown): string[] {
  return cleanTexts(Array.isArray(value) ? value : []);
}

function rowsFromPayload(payload: unknown): SerpTopRow[] | null {
  const rec = asRecord(payload);
  if (!rec || rec.v !== 1 || !Array.isArray(rec.rows)) return null;
  const rows: SerpTopRow[] = [];
  for (const raw of rec.rows) {
    const r = asRecord(raw);
    const position = num(r?.position);
    const url = str(r?.url);
    if (!r || position === null || !url || typeof r.domain !== "string" || typeof r.title !== "string") return null;
    if (r.description !== null && typeof r.description !== "string") return null;
    rows.push({ position, url, domain: r.domain, title: r.title, description: r.description as string | null });
  }
  return rows;
}

/* -------------------------------------------------------------------------- */
/* Relevé                                                                      */
/* -------------------------------------------------------------------------- */

let sharedCache: SerpTopCache | undefined;

/** Relevé en cache, frais et lisible, sans aucun appel ni dépense ; sinon null. */
function cachedResult(
  hit: { payload: unknown; collectedAt: Date } | null,
  p: { keyword: string; locationCode: number; languageCode: string },
  now: Date,
): SerpTop10Result | null {
  if (!hit || !isLabsCacheFresh(hit.collectedAt, now)) return null;
  const rows = rowsFromPayload(hit.payload);
  if (!rows) return null;
  const rec = asRecord(hit.payload);
  return {
    keyword: p.keyword,
    locationCode: p.locationCode,
    languageCode: p.languageCode,
    rows,
    peopleAlsoAsk: textsFromPayload(rec?.peopleAlsoAsk),
    relatedSearches: textsFromPayload(rec?.relatedSearches),
    collectedAt: hit.collectedAt.toISOString(),
    fromCache: true,
    costUsd: 0,
  };
}

/**
 * Relevé déjà en cache (frais et lisible) pour ce mot-clé, ou null : sert au devis du brief (un relevé en cache ne coûte rien).
 * Aucun appel à DataForSEO, aucun compteur, aucune écriture.
 */
export async function peekSerpTop10(
  p: { keyword: string; locationCode: number; languageCode: string },
  deps: { cache?: SerpTopCache; now?: () => Date } = {},
): Promise<SerpTop10Result | null> {
  const keyword = normalizeKeyword(p.keyword ?? "");
  if (!keyword) return null;
  const cache = deps.cache ?? (sharedCache ??= createPrismaSerpTopCache());
  const now = (deps.now ?? (() => new Date()))();
  const hit = await cache.get(keywordCacheTarget(keyword, CACHE_TARGET_PARAMS), p.locationCode, p.languageCode);
  return cachedResult(hit, { keyword, locationCode: p.locationCode, languageCode: p.languageCode }, now);
}
/** Appels identiques en cours, par cache (deux appels simultanés partagent la même promesse). */
const inFlight = new WeakMap<object, Map<string, Promise<SerpTop10Result>>>();

/**
 * Les 10 premiers résultats organiques de Google pour un mot-clé.
 * Erreurs : mot-clé vide (HttpError 400), identifiants absents (DataForSeoNotConfiguredError, avant tout accès base),
 * plafond atteint (DataForSeoCapReachedError, rien n'est envoyé), erreurs DataForSEO traduites en français.
 */
export async function getSerpTop10(
  p: { keyword: string; locationCode: number; languageCode: string; refresh?: boolean },
  deps: SerpTop10Deps = {},
): Promise<SerpTop10Result> {
  const keyword = normalizeKeyword(p.keyword ?? "");
  if (!keyword) throw new HttpError(400, "Indiquez un mot-clé pour relever les résultats de Google.");

  let transport = deps.transport;
  if (!transport) {
    const credentials = loadCredentials(deps.env);
    if (!credentials) throw new DataForSeoNotConfiguredError();
    transport = createFetchTransport(credentials);
  }
  const send = transport;
  const cache = deps.cache ?? (sharedCache ??= createPrismaSerpTopCache());
  const ledger = deps.ledger ?? createPrismaSpendLedger();
  const capUsd = deps.monthlyCapUsd ?? DEFAULT_MONTHLY_CAP_USD;
  const now = deps.now ?? (() => new Date());
  const { locationCode, languageCode } = p;
  const target = keywordCacheTarget(keyword, CACHE_TARGET_PARAMS);

  const flightKey = `${target}|${locationCode}|${languageCode}|${p.refresh ? "r" : ""}`;
  let flights = inFlight.get(cache);
  if (!flights) inFlight.set(cache, (flights = new Map()));
  const running = flights.get(flightKey);
  if (running) return running;

  async function run(): Promise<SerpTop10Result> {
    if (!p.refresh) {
      const cached = cachedResult(await cache.get(target, locationCode, languageCode), { keyword, locationCode, languageCode }, now());
      if (cached) return cached;
    }

    // Plafond vérifié avant l'envoi.
    const month = monthKey(now());
    const spentUsd = roundUsd(await ledger.monthSpentUsd(month));
    const estimatedUsd = SERP_TOP10_LIVE_COST_USD;
    if (roundUsd(spentUsd + estimatedUsd) > capUsd) throw new DataForSeoCapReachedError({ spentUsd, capUsd, estimatedUsd, month });

    let res: Awaited<ReturnType<Transport>>;
    try {
      const seDomain = seDomainForLocationCode(locationCode);
      res = await send({
        method: "POST",
        path: SERP_LIVE_PATH,
        body: [
          {
            keyword,
            location_code: locationCode,
            language_code: languageCode,
            ...(seDomain ? { se_domain: seDomain } : {}),
            device: "desktop",
            os: "windows",
            depth: SERP_TOP_SIZE,
            resolve_poisoned_results: true,
            resolve_goto_urls: true,
          },
        ],
      });
    } catch (err) {
      if (err instanceof DataForSeoApiError) throw err;
      throw new DataForSeoApiError("network", "DataForSEO est injoignable depuis le serveur (réseau coupé).", { retryable: true });
    }

    const root = asRecord(res.json);
    const rootCode = num(root?.status_code);
    if (res.status < 200 || res.status >= 300) throw translateApiError(res.status, rootCode);
    if (!root || rootCode === null || !Array.isArray(root.tasks)) throw unexpectedResponseError();
    if (rootCode !== 20000) throw translateApiError(null, rootCode);

    const task = asRecord(root.tasks[0]);
    const taskCode = num(task?.status_code);
    const taskId = str(task?.id);
    const cost = num(task?.cost) ?? 0;
    if (taskCode !== 20000) {
      // Un relevé refusé peut quand même avoir été facturé.
      if (cost > 0) await ledger.record({ service: SERP_TOP10_SERVICE, costUsd: cost, taskId, at: now() });
      if (taskCode === null) throw unexpectedResponseError();
      throw translateApiError(null, taskCode);
    }
    const first = asArray(task?.result)[0];
    const spent = cost > 0 ? cost : estimatedUsd;
    if (!asRecord(first)) {
      await ledger.record({ service: SERP_TOP10_SERVICE, costUsd: spent, taskId, at: now() });
      throw unexpectedResponseError();
    }

    const rows = parseSerpTop10(first);
    const { peopleAlsoAsk, relatedSearches } = parseSerpQuestions(first);
    const collectedAt = now();
    // La réponse est conservée dès qu'elle arrive : elle est déjà payée.
    try {
      await cache.put(target, locationCode, languageCode, {
        payload: { v: 1, rows, peopleAlsoAsk, relatedSearches, collectedAt: collectedAt.toISOString() },
        itemCount: rows.length,
        collectedAt,
      });
    } finally {
      await ledger.record({ service: SERP_TOP10_SERVICE, costUsd: spent, taskId, at: now() });
    }
    return { keyword, locationCode, languageCode, rows, peopleAlsoAsk, relatedSearches, collectedAt: collectedAt.toISOString(), fromCache: false, costUsd: spent };
  }

  const promise = run().finally(() => {
    flights.delete(flightKey);
  });
  flights.set(flightKey, promise);
  return promise;
}
