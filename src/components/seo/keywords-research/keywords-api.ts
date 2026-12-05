/**
 * Accès réel à la recherche de mots-clés : appels des routes d'API du site (`/api/seo/[siteId]/mots-cles/**`).
 *
 * Les écrans ne connaissent pas les enveloppes brutes du serveur : tout est converti ici vers les types de `api-types.ts`.
 *
 * Recherches payantes (fiche, idées) :
 *  - GET = devis et lecture de la copie en mémoire, JAMAIS d'appel facturé. La réponse est une enveloppe de statut
 *    (`ready`, `needs_call`, `cap_reached`, `not_configured`) ; la présence de données se teste sur `data !== null`,
 *    pas sur `fromCache` (une enveloppe `needs_call` peut porter `fromCache` sans données) ;
 *  - POST = exécution, après confirmation du devis. Le corps porte TOUJOURS `maxCostUsd` = le montant du devis affiché :
 *    si le coût a changé entre-temps, le serveur répond 409 `cost_changed` et l'écran reçoit une `CostChangedError`
 *    avec le nouveau devis ;
 *  - 402 `cap_reached` (plafond mensuel) et 503 `not_configured` (identifiants absents) restent des `ApiError`.
 * Idées : le serveur filtre, trie et pagine, mais l'écran filtre localement ; toutes les pages (200 idées au plus chacune)
 * sont donc relues (la première par le POST, les suivantes par des GET qui lisent la copie en mémoire, sans frais).
 * Les groupes viennent du serveur (`clusters: true`).
 */
import { ApiError } from "@/lib/api-client";
import { hardNavigate } from "@/lib/navigate";
import { IDEAS_DEFAULT_LIMIT, wouldExceedCap } from "@/lib/seo/keywords-research/cost";
import { buildKeywordClusters } from "@/lib/seo/keywords-research/clusters";
import type { KeywordCard, KeywordEnvelope } from "@/lib/seo/keywords-research/engine-types";
import {
  normalizeKeyword,
  type AddListItemInput,
  type ContentStrategyDto,
  type ContentStrategyRequest,
  type KeywordCluster,
  type KeywordHandoff,
  type KeywordIdea,
  type KeywordListDto,
  type KeywordListItemDto,
  type KeywordListSummary,
  type KeywordSearchParams,
} from "@/lib/seo/keywords-research/types";
import type { PaaQuestionDto } from "@/lib/seo/rank-paa-types";
import { COST_CHANGED_NOTICE, CodedApiError, CostChangedError } from "./api-errors";
import type {
  AddItemsResult,
  IdeasFetched,
  IdeasQuery,
  KeywordCardData,
  KeywordExportFile,
  KeywordExportRequest,
  KeywordHandoffResult,
  KeywordListDetail,
  KeywordQuote,
  KeywordsApi,
  StrategyProgressView,
  StrategyState,
} from "./api-types";

/** Taille de page demandée au serveur (le plafond de la route est de 200 par page). */
export const PAGE_SIZE = 200;
/** Pages relues en parallèle au plus. */
const PAGE_BATCH = 4;

/** Message affiché quand l'export demande une recherche qui n'est plus en mémoire. */
export const SEARCH_NOT_CACHED_MESSAGE =
  "Relancez d’abord la recherche : ses résultats ne sont plus en mémoire (ils datent de plus de 30 jours ou la recherche n’a pas été faite), puis exportez de nouveau.";
const NETWORK_MESSAGE = "Le serveur est injoignable. Vérifiez votre connexion, puis réessayez.";
const EMPTY_RESPONSE_MESSAGE = "Le serveur n’a renvoyé aucune donnée. Réessayez dans un instant.";

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// ─────────────────────────────────────────────────────────────
// Transport
// ─────────────────────────────────────────────────────────────

/** Nom de fichier d'un en-tête Content-Disposition (`filename*` en UTF-8 d'abord, puis `filename`) ; nul si absent. */
export function fileNameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const extended = /filename\*\s*=\s*utf-8''([^;]+)/i.exec(header);
  if (extended?.[1]) {
    try {
      const decoded = decodeURIComponent(extended[1].trim().replace(/^"|"$/g, ""));
      if (decoded) return decoded;
    } catch {
      /* encodage invalide : on essaie la forme simple */
    }
  }
  const plain = /filename\s*=\s*(?:"([^"]+)"|([^;]+))/i.exec(header);
  const name = (plain?.[1] ?? plain?.[2] ?? "").trim();
  return name || null;
}

/** Erreur d'une réponse non réussie : message français et code du serveur (`{ error, code }`). */
async function errorFrom(res: Response): Promise<CodedApiError> {
  let message = `Erreur ${res.status}`;
  let code: string | null = null;
  try {
    const body: unknown = await res.json();
    if (isObject(body)) {
      if (typeof body.error === "string" && body.error) message = body.error;
      if (typeof body.code === "string") code = body.code;
    }
  } catch {
    /* réponse non JSON */
  }
  return new CodedApiError(res.status, message, code);
}

/** Appel réseau : session expirée → retour à la connexion ; panne réseau → `ApiError` lisible ; annulation inchangée. */
async function send(url: string, init: { method?: string; body?: unknown } = {}): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, {
      cache: "no-store",
      method: init.method ?? "GET",
      headers: init.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw error;
    throw new ApiError(0, NETWORK_MESSAGE);
  }
  if (res.status === 401 && typeof window !== "undefined" && !window.location.pathname.startsWith("/login")) {
    hardNavigate(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
  }
  if (!res.ok) throw await errorFrom(res);
  return res;
}

async function json<T>(url: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await send(url, init);
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

// ─────────────────────────────────────────────────────────────
// Conversions
// ─────────────────────────────────────────────────────────────

/** Devis d'une enveloppe du moteur. Identifiants absents : erreur 503 (les écrans affichent « non configuré »). */
export function quoteFromEnvelope(envelope: KeywordEnvelope<unknown>): KeywordQuote {
  if (envelope.status === "not_configured") {
    throw new CodedApiError(503, envelope.message ?? "Les identifiants DataForSEO ne sont pas configurés sur le serveur.", "not_configured");
  }
  const { spend } = envelope;
  const usd = envelope.estimateUsd;
  return {
    estimate: { usd, parts: envelope.estimateParts },
    // Des données utilisables (cache valide) : les afficher ne coûte rien. On teste les données, pas `fromCache`.
    fromCache: envelope.status === "ready" && envelope.data !== null,
    cachedAt: envelope.data !== null ? envelope.collectedAt : null,
    spentUsd: spend.spentUsd,
    capUsd: spend.capUsd,
    exceedsCap: envelope.status === "cap_reached" || wouldExceedCap({ spentUsd: spend.spentUsd, estimateUsd: usd, capUsd: spend.capUsd }),
  };
}

interface StrategyQuoteBody {
  estimateUsd: number;
  worstCaseUsd: number;
  parts: { label: string; usd: number }[];
  status: "ready" | "needs_call" | "not_configured" | "cap_reached";
  message: string;
  spend: { spentUsd: number; capUsd: number };
}

/** Devis d'une stratégie (la route le calcule : rien n'est recalculé ici). */
export function quoteFromStrategyQuote(body: StrategyQuoteBody): KeywordQuote {
  if (body.status === "not_configured") throw new CodedApiError(503, body.message || "Les identifiants DataForSEO ne sont pas configurés sur le serveur.", "not_configured");
  return {
    estimate: { usd: body.estimateUsd, parts: body.parts },
    fromCache: body.status === "ready",
    cachedAt: null,
    spentUsd: body.spend.spentUsd,
    capUsd: body.spend.capUsd,
    exceedsCap: body.status === "cap_reached",
    worstCaseUsd: body.worstCaseUsd > body.estimateUsd ? body.worstCaseUsd : null,
  };
}

/** Groupes calculés dans le navigateur, quand le serveur n'en a pas fourni. */
export function groupIdeasLocally(ideas: readonly KeywordIdea[]): KeywordCluster[] {
  return buildKeywordClusters(ideas.map((idea) => ({ keyword: idea.keyword, volume: idea.volume, difficulty: idea.difficulty })));
}

/** Vue d'une page d'idées renvoyée par les routes (voir `IdeasView` côté serveur). */
interface IdeasViewBody {
  mode: IdeasFetched["mode"];
  seed: string;
  locationCode: number;
  languageCode: string;
  providerTotal: number;
  page: number;
  pageCount: number;
  ideas: KeywordIdea[];
  clusters: KeywordCluster[] | null;
  estimatedCostUsd: number;
  actualCostUsd: number;
  fromCache: boolean;
  collectedAt: string;
}

/** Résultat des idées : la première page porte les métadonnées, les suivantes complètent la liste. */
export function ideasFromPages(first: IdeasViewBody, rest: readonly IdeasViewBody[], limit: number): IdeasFetched {
  return {
    mode: first.mode,
    seed: first.seed,
    locationCode: first.locationCode,
    languageCode: first.languageCode,
    ideas: [first, ...rest].flatMap((page) => page.ideas),
    total: first.providerTotal,
    estimatedCostUsd: first.estimatedCostUsd,
    actualCostUsd: first.actualCostUsd,
    fromCache: first.fromCache,
    collectedAt: first.collectedAt,
    limit,
    clusters: first.clusters && first.clusters.length > 0 ? first.clusters : null,
  };
}

function strategyStateOf(body: unknown): StrategyState {
  const raw = isObject(body) ? body : {};
  const strategy = (isObject(raw.strategy) ? raw.strategy : body) as ContentStrategyDto;
  return {
    strategy,
    progress: isObject(raw.progress) ? (raw.progress as unknown as StrategyProgressView) : null,
    resumable: raw.resumable === true,
  };
}

/** Résultat d'un envoi vers le suivi, la rédaction ou le blog du superviseur, à partir de la réponse de la route `envoi`. */
export function handoffResultFrom(body: unknown, siteId: string): KeywordHandoffResult {
  const raw = isObject(body) ? body : {};
  const message = typeof raw.message === "string" && raw.message ? raw.message : "Envoi effectué.";
  if (raw.to === "writing") {
    const doc = Array.isArray(raw.documents) && isObject(raw.documents[0]) ? raw.documents[0] : {};
    const created = doc.created === true;
    return {
      message: typeof doc.message === "string" && doc.message ? doc.message : message,
      href: typeof doc.path === "string" ? doc.path : null,
      created,
      outcome: created ? "created" : "existing",
      documentId: typeof doc.documentId === "string" ? doc.documentId : null,
    };
  }
  if (raw.to === "supervisor_blog") {
    const rec = Array.isArray(raw.recommendations) && isObject(raw.recommendations[0]) ? raw.recommendations[0] : {};
    const created = rec.created === true;
    return {
      message: typeof rec.message === "string" && rec.message ? rec.message : message,
      href: typeof rec.path === "string" ? rec.path : `/seo/superviseur?site=${encodeURIComponent(siteId)}&etape=tout`,
      created,
      outcome: created ? "created" : "existing",
      documentId: typeof rec.recommendationId === "string" ? rec.recommendationId : null,
    };
  }
  const report = isObject(raw.report) ? raw.report : {};
  const num = (key: string) => (typeof report[key] === "number" ? (report[key] as number) : 0);
  const added = num("added") + num("reactivated");
  const outcome = added > 0 ? "created" : num("alreadyTracked") > 0 ? "existing" : "refused";
  return {
    message,
    href: outcome === "refused" ? null : `/seo/${encodeURIComponent(siteId)}/positions`,
    created: outcome === "created",
    outcome,
    documentId: null,
  };
}

// ─────────────────────────────────────────────────────────────
// Accès
// ─────────────────────────────────────────────────────────────

function query(params: Record<string, string | number | undefined>): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined) sp.set(key, String(value));
  return sp.toString();
}

export function createRemoteKeywordsApi(siteId: string): KeywordsApi {
  const base = `/api/seo/${encodeURIComponent(siteId)}/mots-cles`;
  const listUrl = (listId: string) => `${base}/listes/${encodeURIComponent(listId)}`;

  // Montant du dernier devis affiché pour chaque recherche : c'est lui qui est renvoyé comme `maxCostUsd` à la confirmation.
  const shown = new Map<string, number>();

  const searchKey = (kind: string, p: KeywordSearchParams, extra = "") => `${kind}|${normalizeKeyword(p.query)}|${p.locationCode}|${p.languageCode}|${extra}`;
  const strategyKey = (r: ContentStrategyRequest) => `strategie|${[...r.seeds].map(normalizeKeyword).sort().join(",")}|${r.locationCode}|${r.languageCode}`;

  /** Remplace une erreur 409 `cost_changed` par une `CostChangedError` qui porte le nouveau devis (recalculé, gratuit). */
  async function guardCost<T>(requote: () => Promise<KeywordQuote>, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (error instanceof CodedApiError && error.code === "cost_changed") {
        let quote: KeywordQuote | null = null;
        try {
          quote = await requote();
        } catch {
          /* le message seul sera affiché */
        }
        throw new CostChangedError(error.message || COST_CHANGED_NOTICE, quote);
      }
      throw error;
    }
  }

  async function shownCost(key: string, requote: () => Promise<KeywordQuote>): Promise<number> {
    const known = shown.get(key);
    if (known !== undefined) return known;
    return (await requote()).estimate.usd;
  }

  // ── Fiche ──
  const cardQuery = (p: KeywordSearchParams) => query({ q: p.query, lieu: p.locationCode, langue: p.languageCode });

  async function quoteCard(params: KeywordSearchParams): Promise<KeywordQuote> {
    const envelope = await json<KeywordEnvelope<KeywordCard>>(`${base}/recherche/fiche?${cardQuery(params)}`);
    const quote = quoteFromEnvelope(envelope);
    shown.set(searchKey("fiche", params), quote.estimate.usd);
    return quote;
  }

  // ── Idées ──
  const limitOf = (q: IdeasQuery) => q.limit ?? IDEAS_DEFAULT_LIMIT;
  const ideasKey = (q: IdeasQuery) => searchKey("idees", q, `${q.mode}|${limitOf(q)}`);
  const ideasQuery = (q: IdeasQuery, page: number, pageSize: number) =>
    query({ q: q.query, lieu: q.locationCode, langue: q.languageCode, mode: q.mode, limite: limitOf(q), page, taille: pageSize });

  async function quoteIdeas(q: IdeasQuery): Promise<KeywordQuote> {
    // Une seule idée par page : le devis n'a pas besoin de la liste.
    const envelope = await json<KeywordEnvelope<IdeasViewBody>>(`${base}/recherche/idees?${ideasQuery(q, 1, 1)}`);
    const quote = quoteFromEnvelope(envelope);
    shown.set(ideasKey(q), quote.estimate.usd);
    return quote;
  }

  /** Pages 2 à `pageCount` des idées d'une recherche déjà en mémoire. */
  async function remainingPages(q: IdeasQuery, pageCount: number): Promise<IdeasViewBody[]> {
    const pages: IdeasViewBody[] = [];
    for (let start = 2; start <= pageCount; start += PAGE_BATCH) {
      const numbers = Array.from({ length: Math.min(PAGE_BATCH, pageCount - start + 1) }, (_, i) => start + i);
      const batch = await Promise.all(
        numbers.map(async (page) => {
          const envelope = await json<KeywordEnvelope<IdeasViewBody>>(`${base}/recherche/idees?${ideasQuery(q, page, PAGE_SIZE)}`);
          if (envelope.data === null) throw new CodedApiError(409, SEARCH_NOT_CACHED_MESSAGE, "search_not_cached");
          return envelope.data;
        }),
      );
      pages.push(...batch);
    }
    return pages;
  }

  // ── Stratégie ──
  async function quoteStrategy(request: ContentStrategyRequest): Promise<KeywordQuote> {
    const { seeds, locationCode, languageCode } = request;
    const body = await json<StrategyQuoteBody>(`${base}/strategie`, { method: "POST", body: { action: "quote", seeds, locationCode, languageCode } });
    const quote = quoteFromStrategyQuote(body);
    shown.set(strategyKey(request), quote.estimate.usd);
    return quote;
  }

  async function getStrategy(id: string): Promise<StrategyState> {
    return strategyStateOf(await json<unknown>(`${base}/strategie/${encodeURIComponent(id)}`));
  }

  return {
    demo: false,

    // Fiche d'un mot-clé
    quoteCard,
    async fetchCard(params, options): Promise<KeywordCardData> {
      const maxCostUsd = await shownCost(searchKey("fiche", params), () => quoteCard(params));
      const envelope = await guardCost(
        () => quoteCard(params),
        () =>
          json<KeywordEnvelope<KeywordCard>>(`${base}/recherche/fiche`, {
            method: "POST",
            body: { query: params.query, locationCode: params.locationCode, languageCode: params.languageCode, refresh: options?.force === true, maxCostUsd },
          }),
      );
      if (envelope.data === null) throw new ApiError(502, EMPTY_RESPONSE_MESSAGE);
      return { overview: envelope.data.overview, serp: envelope.data.serp, fromCache: envelope.fromCache, actualCostUsd: envelope.chargedUsd ?? 0 };
    },

    // Idées
    quoteIdeas,
    async fetchIdeas(q, options): Promise<IdeasFetched> {
      const limit = limitOf(q);
      const maxCostUsd = await shownCost(ideasKey(q), () => quoteIdeas(q));
      const envelope = await guardCost(
        () => quoteIdeas(q),
        () =>
          json<KeywordEnvelope<IdeasViewBody>>(`${base}/recherche/idees`, {
            method: "POST",
            body: {
              query: q.query,
              locationCode: q.locationCode,
              languageCode: q.languageCode,
              mode: q.mode,
              limit,
              page: 1,
              pageSize: PAGE_SIZE,
              clusters: true,
              refresh: options?.force === true,
              maxCostUsd,
            },
          }),
      );
      if (envelope.data === null) throw new ApiError(502, EMPTY_RESPONSE_MESSAGE);
      return ideasFromPages(envelope.data, await remainingPages(q, envelope.data.pageCount), limit);
    },
    groupIdeas: (ideas: KeywordIdea[]) => groupIdeasLocally(ideas),

    // Stratégie de contenu
    quoteStrategy,
    async startStrategy(request) {
      const maxCostUsd = await shownCost(strategyKey(request), () => quoteStrategy(request));
      const { seeds, locationCode, languageCode } = request;
      const body = await guardCost(
        () => quoteStrategy(request),
        () => json<unknown>(`${base}/strategie`, { method: "POST", body: { action: "start", seeds, locationCode, languageCode, maxCostUsd } }),
      );
      return strategyStateOf(body);
    },
    async resumeStrategy(strategyId, request) {
      const maxCostUsd = await shownCost(strategyKey(request), () => quoteStrategy(request));
      const body = await guardCost(
        () => quoteStrategy(request),
        () => json<unknown>(`${base}/strategie`, { method: "POST", body: { action: "resume", strategyId, maxCostUsd } }),
      );
      return strategyStateOf(body);
    },
    getStrategy,
    async latestStrategy() {
      const body = await json<unknown>(`${base}/strategie?${query({ limite: 1 })}`);
      const list = isObject(body) && Array.isArray(body.strategies) ? (body.strategies as ContentStrategyDto[]) : [];
      const latest = list[0];
      return latest ? getStrategy(latest.id) : null;
    },

    // Listes
    async listLists() {
      const body = await json<{ lists?: KeywordListSummary[] }>(`${base}/listes`);
      return Array.isArray(body?.lists) ? body.lists : [];
    },
    async createList(input) {
      return (await json<{ list: KeywordListDto }>(`${base}/listes`, { method: "POST", body: input })).list;
    },
    async updateList(listId, input) {
      return (await json<{ list: KeywordListDto }>(listUrl(listId), { method: "PATCH", body: input })).list;
    },
    async deleteList(listId) {
      await json<unknown>(listUrl(listId), { method: "DELETE" });
    },
    async getList(listId): Promise<KeywordListDetail> {
      interface Page {
        list: KeywordListDto;
        items: KeywordListItemDto[];
        pageCount: number;
      }
      const first = await json<Page>(`${listUrl(listId)}?${query({ page: 1, taille: PAGE_SIZE })}`);
      const items = [...first.items];
      for (let start = 2; start <= first.pageCount; start += PAGE_BATCH) {
        const numbers = Array.from({ length: Math.min(PAGE_BATCH, first.pageCount - start + 1) }, (_, i) => start + i);
        const pages = await Promise.all(numbers.map((page) => json<Page>(`${listUrl(listId)}?${query({ page, taille: PAGE_SIZE })}`)));
        for (const page of pages) items.push(...page.items);
      }
      return { list: first.list, items };
    },
    async addItems(listId, items: AddListItemInput[]): Promise<AddItemsResult> {
      const body = await json<{ added?: number; alreadyPresent?: number }>(`${listUrl(listId)}/elements`, { method: "POST", body: { items } });
      return { added: body?.added ?? 0, skipped: body?.alreadyPresent ?? 0 };
    },
    async removeItem(listId, itemId) {
      await json<unknown>(`${listUrl(listId)}/elements/${encodeURIComponent(itemId)}`, { method: "DELETE" });
    },
    async updateItem(listId, itemId, input) {
      return (await json<{ item: KeywordListItemDto }>(`${listUrl(listId)}/elements/${encodeURIComponent(itemId)}`, { method: "PATCH", body: input })).item;
    },

    // Questions « Autres questions posées » (lecture gratuite)
    async listQuestions(options = {}) {
      const body = await json<{ questions?: PaaQuestionDto[]; truncated?: boolean }>(`${base}/questions?${query({ mot: options.keyword, limite: options.limit })}`);
      return { questions: Array.isArray(body?.questions) ? body.questions : [], truncated: body?.truncated === true };
    },

    // Envois et exports
    async sendHandoff(handoff: KeywordHandoff) {
      const body = await json<unknown>(`${base}/envoi`, {
        method: "POST",
        body: { to: handoff.to, items: [{ keyword: handoff.keyword, locationCode: handoff.locationCode, languageCode: handoff.languageCode }] },
      });
      return handoffResultFrom(body, siteId);
    },
    async exportKeywords(request: KeywordExportRequest): Promise<KeywordExportFile> {
      const { source } = request;
      const body =
        source.type === "list"
          ? { source: "liste", liste: source.listId, format: request.format, colonnes: request.columns }
          : {
              source: "idees",
              q: source.seed,
              lieu: source.locationCode,
              langue: source.languageCode,
              mode: source.mode,
              limite: source.limit ?? IDEAS_DEFAULT_LIMIT,
              format: request.format,
              colonnes: request.columns,
              // Une sélection de mots-clés est exportée telle quelle : le serveur n'y applique pas le filtre de l'écran.
              ...(source.keywords && source.keywords.length > 0 ? { keywords: source.keywords } : { filtre: source.filter }),
            };
      try {
        const res = await send(`${base}/export`, { method: "POST", body });
        const blob = await res.blob();
        const fallback = request.format === "xlsx" ? "mots-cles.xlsx" : "mots-cles.csv";
        return {
          blob,
          fileName: fileNameFromDisposition(res.headers.get("Content-Disposition")) ?? fallback,
          truncated: res.headers.get("X-Export-Truncated") === "1",
        };
      } catch (error) {
        if (error instanceof CodedApiError && error.code === "search_not_cached") throw new CodedApiError(409, SEARCH_NOT_CACHED_MESSAGE, "search_not_cached");
        throw error;
      }
    },
  };
}
