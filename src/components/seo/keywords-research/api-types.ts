/**
 * Accès aux données de la recherche de mots-clés pour les écrans.
 *
 * Les écrans ne font aucun appel réseau eux-mêmes : ils reçoivent un objet `KeywordsApi`. Deux implémentations existent :
 * `keywords-demo.ts` (données de démonstration typées, sans réseau, réservées aux tests) et `keywords-api.ts` (appels des
 * routes d'API du site). `api-source.ts` choisit l'une des deux. Les échecs sont des `ApiError` de `@/lib/api-client`
 * (402 : plafond atteint, 503 : service non configuré, 404, 409, 400 avec un message français). Un coût qui a changé entre
 * le devis et la confirmation est une `CostChangedError` (voir `api-errors.ts`) qui porte le nouveau devis.
 */
import type { KeywordCostPart } from "@/lib/seo/keywords-research/engine-types";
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
import type { PaaQuestionsDto } from "@/lib/seo/rank-paa-types";

/** Contexte de site d'un écran : lieu et langue proposés par défaut. */
export interface KeywordsScreenContext {
  siteId: string;
  /** Code de lieu DataForSEO du pays du site (2250 pour la France). */
  locationCode: number;
  /** Code de langue à 2 lettres. */
  languageCode: string;
  /** Requêtes réelles du site à proposer à l'état vide de l'explorateur ; absent ou vide = exemples génériques. */
  exampleQueries?: readonly string[];
}

/** Coût estimé d'une recherche, détaillé par appel. */
export interface QuoteEstimate {
  usd: number;
  /** Lignes du devis (libellé français et montant) ; leur somme vaut `usd`. */
  parts: KeywordCostPart[];
}

/** Devis d'une recherche payante, affiché AVANT l'appel. */
export interface KeywordQuote {
  /**
   * Coût de l'appel s'il a lieu. Quand une copie récente existe (`fromCache`), c'est le coût d'une actualisation forcée.
   * Ce montant est renvoyé au serveur comme plafond de la confirmation (`maxCostUsd`).
   */
  estimate: QuoteEstimate;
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
  /** Coût maximal si rien n'était en mémoire (stratégie de contenu) ; absent ou nul quand il ne diffère pas du devis. */
  worstCaseUsd?: number | null;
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

/**
 * Idées d'un mode, toutes pages réunies. `limit` est la limite demandée au fournisseur : elle fait partie de la clé de la
 * copie en mémoire, l'export doit donc la renvoyer telle quelle. `clusters` : groupes calculés par le serveur sur toutes
 * les idées ; absents ou nuls, l'écran les calcule localement.
 */
export interface IdeasFetched extends KeywordIdeasResult {
  limit?: number;
  clusters?: KeywordCluster[] | null;
}

/** Colonnes et sources d'un export. */
export type KeywordExportSource =
  | {
      type: "ideas";
      mode: IdeaMode;
      seed: string;
      locationCode: number;
      languageCode: string;
      /** Limite de la recherche d'origine : l'export relit la copie en mémoire de CETTE recherche. */
      limit?: number;
      filter: KeywordFilter;
      keywords?: string[];
    }
  | { type: "list"; listId: string };

export interface KeywordExportRequest {
  format: "csv" | "xlsx";
  columns: KeywordExportColumn[];
  source: KeywordExportSource;
}

export interface KeywordExportFile {
  blob: Blob;
  fileName: string;
  /** Vrai si le fichier a été coupé au plafond de lignes d'un export. */
  truncated?: boolean;
}

/**
 * Issue d'un envoi vers le suivi ou la rédaction :
 *  - `created` : le mot-clé est ajouté au suivi, ou un nouveau brouillon est créé ;
 *  - `existing` : il était déjà présent (suivi), ou un brouillon vierge existait déjà (rédaction) ;
 *  - `refused` : rien n'a été ajouté (plafond de mots-clés suivis atteint, mot-clé refusé).
 */
export type KeywordHandoffOutcome = "created" | "existing" | "refused";

/** Résultat d'un envoi vers le suivi ou la rédaction. */
export interface KeywordHandoffResult {
  /** Message français affiché à l'utilisateur. */
  message: string;
  /** Lien vers l'écran de destination (document de rédaction, suivi des positions), s'il existe. */
  href: string | null;
  /** Vrai si quelque chose a été créé ou ajouté ; faux si le mot-clé était déjà présent ou si l'envoi a été refusé. */
  created: boolean;
  outcome?: KeywordHandoffOutcome;
  /** Identifiant du document de rédaction concerné (envoi vers la rédaction). */
  documentId?: string | null;
}

export interface AddItemsResult {
  added: number;
  /** Éléments ignorés parce qu'ils étaient déjà dans la liste. */
  skipped: number;
}

/** Avancement de l'étape en cours d'une stratégie (`stepsDone` sur `stepsTotal` pour cette étape seulement). */
export interface StrategyProgressView {
  phase: "ideas" | "serp" | "overview" | "grouping" | "done" | "failed";
  /** Phrase française, par exemple « Relevé des dix premiers résultats : 8 sur 16 ». */
  label: string;
  stepsDone: number;
  stepsTotal: number;
}

/** État d'une stratégie : la stratégie, son avancement et la possibilité de la reprendre. */
export interface StrategyState {
  strategy: ContentStrategyDto;
  progress: StrategyProgressView | null;
  /** Vrai si la stratégie a échoué, ou ne tourne plus alors qu'elle est « en cours » : une reprise est possible. */
  resumable: boolean;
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
  fetchIdeas(query: IdeasQuery, options?: { force?: boolean }): Promise<IdeasFetched>;
  /** Groupes automatiques sur 3 niveaux, calcul local de repli quand le serveur n'a pas fourni les siens (déterministe). */
  groupIdeas(ideas: KeywordIdea[]): KeywordCluster[];

  // Stratégie de contenu
  quoteStrategy(request: ContentStrategyRequest): Promise<KeywordQuote>;
  startStrategy(request: ContentStrategyRequest): Promise<StrategyState>;
  /** Reprend une stratégie échouée ou interrompue, sans repayer ce qui l'est déjà (`request` sert à retrouver le devis affiché). */
  resumeStrategy(strategyId: string, request: ContentStrategyRequest): Promise<StrategyState>;
  getStrategy(id: string): Promise<StrategyState>;
  /** Dernière stratégie du site, nulle s'il n'y en a pas. */
  latestStrategy(): Promise<StrategyState | null>;

  // Listes
  listLists(): Promise<KeywordListSummary[]>;
  createList(input: { name: string; tags: string[] }): Promise<KeywordListDto>;
  updateList(listId: string, input: { name?: string; tags?: string[] }): Promise<KeywordListDto>;
  deleteList(listId: string): Promise<void>;
  getList(listId: string): Promise<KeywordListDetail>;
  addItems(listId: string, items: AddListItemInput[]): Promise<AddItemsResult>;
  removeItem(listId: string, itemId: string): Promise<void>;
  updateItem(listId: string, itemId: string, input: { tags?: string[]; note?: string | null }): Promise<KeywordListItemDto>;

  /**
   * Questions « Autres questions posées » déjà relevées avec les positions du site (lecture gratuite, aucun appel DataForSEO).
   * Facultatif : absent des données de démonstration, le panneau n'est alors pas affiché.
   */
  listQuestions?(options?: { keyword?: string; limit?: number }): Promise<PaaQuestionsDto>;

  // Envois et exports
  sendHandoff(handoff: KeywordHandoff): Promise<KeywordHandoffResult>;
  exportKeywords(request: KeywordExportRequest): Promise<KeywordExportFile>;
}
