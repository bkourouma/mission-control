/**
 * Accès réel à la recherche de mots-clés : appels des routes d'API du site.
 *
 * Les chemins et les formes de réponse sont ceux prévus par l'architecture (voir « Routes d'API prévues » dans
 * docs/ARCHITECTURE.md) ; ils sont à confirmer lors du branchement aux routes réelles. Les réponses sont déballées
 * avec tolérance : enveloppées (`{ list: … }`, `{ lists: … }`…) ou nues, les deux sont acceptées.
 * Les échecs sont des `ApiError` qui portent le message français renvoyé par le serveur (402, 503, 404, 409…).
 */
import { ApiError, api } from "@/lib/api-client";
import type {
  AddListItemInput,
  ContentStrategyDto,
  ContentStrategyRequest,
  KeywordCluster,
  KeywordHandoff,
  KeywordIdea,
  KeywordIdeasResult,
  KeywordListDto,
  KeywordListItemDto,
  KeywordListSummary,
  KeywordSearchParams,
} from "@/lib/seo/keywords-research/types";
import type {
  AddItemsResult,
  IdeasQuery,
  KeywordCardData,
  KeywordExportFile,
  KeywordExportRequest,
  KeywordHandoffResult,
  KeywordListDetail,
  KeywordQuote,
  KeywordsApi,
} from "./api-types";
import { groupIdeasLocal } from "./demo-clusters";

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Déballe une réponse enveloppée : si l'objet porte l'une des clés données, renvoie sa valeur ; sinon la réponse
 * est considérée comme nue et renvoyée telle quelle.
 */
export function unwrap<T>(value: unknown, keys: readonly string[]): T {
  if (isObject(value)) {
    for (const key of keys) {
      if (key in value) return value[key] as T;
    }
  }
  return value as T;
}

/** Tableau d'une réponse de liste, nue ou enveloppée ; vide si la forme est inattendue. */
export function unwrapArray<T>(value: unknown, keys: readonly string[]): T[] {
  const inner = unwrap<unknown>(value, keys);
  return Array.isArray(inner) ? (inner as T[]) : [];
}

/** Détail d'une liste : `{ list, items }`, `{ list: { …, items } }` ou la liste elle-même avec ses `items`. */
export function unwrapListDetail(value: unknown): KeywordListDetail {
  const root = unwrap<unknown>(value, ["detail", "data"]);
  if (isObject(root)) {
    if (isObject(root.list)) {
      const { items: nested, ...rest } = root.list;
      const items = Array.isArray(root.items) ? root.items : Array.isArray(nested) ? nested : [];
      return { list: (Array.isArray(nested) ? rest : root.list) as unknown as KeywordListDto, items: items as KeywordListItemDto[] };
    }
    if (Array.isArray(root.items)) {
      const { items, ...list } = root;
      return { list: list as unknown as KeywordListDto, items: items as KeywordListItemDto[] };
    }
  }
  throw new ApiError(502, "La réponse du serveur est inattendue.");
}

function keywordsBase(siteId: string): string {
  return `/api/seo/${encodeURIComponent(siteId)}/mots-cles`;
}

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

/** Erreur d'une réponse non réussie, avec le message du serveur (même lecture que `api()`). */
async function errorFrom(res: Response): Promise<ApiError> {
  let message = `Erreur ${res.status}`;
  try {
    message = ((await res.json()) as { error?: string }).error ?? message;
  } catch {
    /* réponse non JSON */
  }
  return new ApiError(res.status, message);
}

function toHandoffResult(value: unknown): KeywordHandoffResult {
  const raw = unwrap<unknown>(value, ["result", "handoff"]);
  const obj = isObject(raw) ? raw : {};
  return {
    message: typeof obj.message === "string" && obj.message ? obj.message : "Envoi effectué.",
    href: typeof obj.href === "string" ? obj.href : null,
    created: typeof obj.created === "boolean" ? obj.created : true,
  };
}

function toAddItemsResult(value: unknown): AddItemsResult {
  const raw = unwrap<unknown>(value, ["result"]);
  const obj = isObject(raw) ? raw : {};
  return {
    added: typeof obj.added === "number" ? obj.added : 0,
    skipped: typeof obj.skipped === "number" ? obj.skipped : 0,
  };
}

export function createRemoteKeywordsApi(siteId: string): KeywordsApi {
  const base = keywordsBase(siteId);
  const listUrl = (listId: string) => `${base}/listes/${encodeURIComponent(listId)}`;

  return {
    demo: false,

    // Fiche d'un mot-clé
    async quoteCard(params: KeywordSearchParams) {
      const res = await api<unknown>(`${base}/recherche/fiche`, { method: "POST", body: { ...params, devis: true } });
      return unwrap<KeywordQuote>(res, ["quote", "devis"]);
    },
    async fetchCard(params: KeywordSearchParams, options) {
      const res = await api<unknown>(`${base}/recherche/fiche`, {
        method: "POST",
        body: { ...params, ...(options?.force ? { force: true } : {}) },
      });
      return unwrap<KeywordCardData>(res, ["card", "fiche"]);
    },

    // Idées
    async quoteIdeas(query: IdeasQuery) {
      const res = await api<unknown>(`${base}/recherche/idees`, { method: "POST", body: { ...query, devis: true } });
      return unwrap<KeywordQuote>(res, ["quote", "devis"]);
    },
    async fetchIdeas(query: IdeasQuery, options) {
      const res = await api<unknown>(`${base}/recherche/idees`, {
        method: "POST",
        body: { ...query, ...(options?.force ? { force: true } : {}) },
      });
      return unwrap<KeywordIdeasResult>(res, ["result"]);
    },
    // Calcul local en attendant que le moteur fournisse le calcul définitif des groupes.
    groupIdeas(ideas: KeywordIdea[]): KeywordCluster[] {
      return groupIdeasLocal(ideas);
    },

    // Stratégie de contenu
    async quoteStrategy(request: ContentStrategyRequest) {
      const res = await api<unknown>(`${base}/strategie`, { method: "POST", body: { ...request, devis: true } });
      return unwrap<KeywordQuote>(res, ["quote", "devis"]);
    },
    async startStrategy(request: ContentStrategyRequest) {
      const res = await api<unknown>(`${base}/strategie`, { method: "POST", body: request });
      return unwrap<ContentStrategyDto>(res, ["strategy", "strategie"]);
    },
    async getStrategy(id: string) {
      const res = await api<unknown>(`${base}/strategie?id=${encodeURIComponent(id)}`);
      return unwrap<ContentStrategyDto>(res, ["strategy", "strategie"]);
    },
    async latestStrategy() {
      const res = await api<unknown>(`${base}/strategie`);
      if (res === undefined || res === null) return null;
      return unwrap<ContentStrategyDto | null | undefined>(res, ["strategy", "strategie"]) ?? null;
    },

    // Listes
    async listLists() {
      const res = await api<unknown>(`${base}/listes`);
      return unwrapArray<KeywordListSummary>(res, ["lists", "listes", "items"]);
    },
    async createList(input) {
      const res = await api<unknown>(`${base}/listes`, { method: "POST", body: input });
      return unwrap<KeywordListDto>(res, ["list", "liste"]);
    },
    async updateList(listId, input) {
      const res = await api<unknown>(listUrl(listId), { method: "PATCH", body: input });
      return unwrap<KeywordListDto>(res, ["list", "liste"]);
    },
    async deleteList(listId) {
      await api<unknown>(listUrl(listId), { method: "DELETE" });
    },
    async getList(listId) {
      const res = await api<unknown>(listUrl(listId));
      return unwrapListDetail(res);
    },
    async addItems(listId, items: AddListItemInput[]) {
      const res = await api<unknown>(`${listUrl(listId)}/elements`, { method: "POST", body: { items } });
      return toAddItemsResult(res);
    },
    async removeItem(listId, itemId) {
      await api<unknown>(`${listUrl(listId)}/elements/${encodeURIComponent(itemId)}`, { method: "DELETE" });
    },
    async updateItem(listId, itemId, input) {
      const res = await api<unknown>(`${listUrl(listId)}/elements/${encodeURIComponent(itemId)}`, { method: "PATCH", body: input });
      return unwrap<KeywordListItemDto>(res, ["item", "element"]);
    },

    // Envois et exports
    async sendHandoff(handoff: KeywordHandoff) {
      const res = await api<unknown>(`${base}/envoi`, { method: "POST", body: handoff });
      return toHandoffResult(res);
    },
    async exportKeywords(request: KeywordExportRequest): Promise<KeywordExportFile> {
      // La réponse est un fichier : `api()` lirait du JSON, on appelle donc `fetch` directement pour cet appel seul.
      const res = await fetch(`${base}/export`, {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
      });
      if (!res.ok) throw await errorFrom(res);
      const blob = await res.blob();
      const fallback = request.format === "xlsx" ? "mots-cles.xlsx" : "mots-cles.csv";
      return { blob, fileName: fileNameFromDisposition(res.headers.get("Content-Disposition")) ?? fallback };
    },
  };
}
