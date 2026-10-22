/**
 * Accès aux données de la recherche de mots-clés pour les écrans.
 *
 * Les écrans ne font aucun appel réseau eux-mêmes : ils reçoivent un objet `KeywordsApi`. Deux implémentations existent :
 * `keywords-demo.ts` (données de démonstration typées, sans réseau) et `keywords-api.ts` (appels des routes d'API du site).
 * `api-source.ts` choisit l'une des deux. Les échecs sont des `ApiError` de `@/lib/api-client`
 * (402 : plafond atteint, 503 : service non configuré, 404, 409, 400 avec un message français).
 */
import type { CostEstimate } from "@/lib/seo/keywords-research/cost";
import type {
  AddListItemInput,
  ContentStrategyDto,
  ContentStrategyRequest,
  IdeaMode,
  KeywordCluster,
  KeywordExportColumn,
  KeywordFilter,
  KeywordHandoff,
  KeywordIdea,
  KeywordIdeasResult,
  KeywordListDto,
  KeywordListItemDto,
  KeywordListSummary,
  KeywordOverview,
  KeywordSearchParams,
  KeywordSerpOverview,
} from "@/lib/seo/keywords-research/types";

/** Contexte de site d'un écran : lieu et langue proposés par défaut. */
export interface KeywordsScreenContext {
  siteId: string;
  /** Code de lieu DataForSEO du pays du site (2250 pour la France). */
  locationCode: number;
  /** Code de langue à 2 lettres. */
  languageCode: string;
}

/** Devis d'une recherche payante, affiché AVANT l'appel. */
export interface KeywordQuote {
  /** Coût de l'appel s'il a lieu (toujours le tarif complet, même si une copie en cache existe). */
  estimate: CostEstimate;
  /** Vrai si une recherche identique de moins de 30 jours existe : elle ne coûte rien, sauf si on force l'actualisation. */
  fromCache: boolean;
  /** Date des données en cache (ISO), nulle sans cache. */
  cachedAt: string | null;
  /** Dépense DataForSEO du mois, en dollars. */
  spentUsd: number;
  /** Plafond mensuel, en dollars. */
  capUsd: number;
  /** Vrai si l'appel dépasserait le plafond : l'écran désactive la confirmation et affiche `capReachedMessage`. */
  exceedsCap: boolean;
}

/** Fiche d'un mot-clé et ses 10 premiers résultats. */
export interface KeywordCardData {
  overview: KeywordOverview;
  serp: KeywordSerpOverview;
  fromCache: boolean;
  /** Coût réellement facturé (0 si servi par le cache). */
  actualCostUsd: number;
}

export interface IdeasQuery extends KeywordSearchParams {
  mode: IdeaMode;
  /** Nombre de résultats demandés (700 par défaut, 1 000 au plus). */
  limit?: number;
}

/** Colonnes et sources d'un export. */
export type KeywordExportSource =
  | { type: "ideas"; mode: IdeaMode; seed: string; locationCode: number; languageCode: string; filter: KeywordFilter; keywords?: string[] }
  | { type: "list"; listId: string };

export interface KeywordExportRequest {
  format: "csv" | "xlsx";
  columns: KeywordExportColumn[];
  source: KeywordExportSource;
}

export interface KeywordExportFile {
  blob: Blob;
  fileName: string;
}

/** Résultat d'un envoi vers le suivi ou la rédaction. */
export interface KeywordHandoffResult {
  /** Message français affiché à l'utilisateur. */
  message: string;
  /** Lien vers l'écran de destination (document créé, suivi des positions), s'il existe. */
  href: string | null;
  /** Faux si le mot-clé était déjà présent à la destination. */
  created: boolean;
}

export interface AddItemsResult {
  added: number;
  /** Éléments ignorés parce qu'ils étaient déjà dans la liste. */
  skipped: number;
}

export interface KeywordListDetail {
  list: KeywordListDto;
  items: KeywordListItemDto[];
}

export interface KeywordsApi {
  /** `true` pour les données de démonstration : les écrans affichent un bandeau. */
  readonly demo: boolean;

  // Fiche d'un mot-clé
  quoteCard(params: KeywordSearchParams): Promise<KeywordQuote>;
  /** `force` ignore le cache (le coût complet est alors facturé). */
  fetchCard(params: KeywordSearchParams, options?: { force?: boolean }): Promise<KeywordCardData>;

  // Idées
  quoteIdeas(query: IdeasQuery): Promise<KeywordQuote>;
  fetchIdeas(query: IdeasQuery, options?: { force?: boolean }): Promise<KeywordIdeasResult>;
  /** Groupes automatiques sur 3 niveaux (calcul local, déterministe). */
  groupIdeas(ideas: KeywordIdea[]): KeywordCluster[];

  // Stratégie de contenu
  quoteStrategy(request: ContentStrategyRequest): Promise<KeywordQuote>;
  startStrategy(request: ContentStrategyRequest): Promise<ContentStrategyDto>;
  getStrategy(id: string): Promise<ContentStrategyDto>;
  /** Dernière stratégie du site, nulle s'il n'y en a pas. */
  latestStrategy(): Promise<ContentStrategyDto | null>;

  // Listes
  listLists(): Promise<KeywordListSummary[]>;
  createList(input: { name: string; tags: string[] }): Promise<KeywordListDto>;
  updateList(listId: string, input: { name?: string; tags?: string[] }): Promise<KeywordListDto>;
  deleteList(listId: string): Promise<void>;
  getList(listId: string): Promise<KeywordListDetail>;
  addItems(listId: string, items: AddListItemInput[]): Promise<AddItemsResult>;
  removeItem(listId: string, itemId: string): Promise<void>;
  updateItem(listId: string, itemId: string, input: { tags?: string[]; note?: string | null }): Promise<KeywordListItemDto>;

  // Envois et exports
  sendHandoff(handoff: KeywordHandoff): Promise<KeywordHandoffResult>;
  exportKeywords(request: KeywordExportRequest): Promise<KeywordExportFile>;
}
