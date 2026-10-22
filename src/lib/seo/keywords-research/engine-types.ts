/**
 * Contrats internes du moteur de recherche de mots-clés (F13) : ce que les modules du moteur s'échangent.
 * Module PUR (types et une constante, aucun import serveur) : importable côté navigateur ET côté serveur.
 *
 * Organisation :
 *  - `labs-runner.ts`   : un appel DataForSEO facturé (plafond vérifié AVANT l'envoi, coût réel enregistré) → `LabsRunner` ;
 *  - `labs-client.ts`   : les appels de la recherche de mots-clés au-dessus du runner → `KeywordLabsClient` ;
 *  - `cache.ts`         : cache de 30 jours (`SeoLabsCache`) → `KeywordCacheStore` ;
 *  - `service.ts`       : cache d'abord, devis, plafond, exécution → `KeywordEngine` ;
 *  - `strategy*.ts`     : stratégie de contenu (tâche de fond) ;
 *  - `clusters.ts`, `filters.ts`, `export.ts`, `lists.ts`, `handoff.ts` : calculs locaux et données des listes.
 *
 * Les formes de réponse de DataForSEO sont supposées d'après sa documentation : elles sont à confirmer au premier appel réel.
 */
import type { SpendLedger } from "@/lib/dataforseo/spend";
import type { SpendStatus } from "@/lib/seo/rank-types";
import type { LabsCallId } from "./cost";
import type { IdeaMode, KeywordIdea, KeywordIdeasResult, KeywordOverview, KeywordSearchParams, KeywordSerpOverview, SerpOverviewRow } from "./types";

// ─────────────────────────────────────────────────────────────
// Appel facturé
// ─────────────────────────────────────────────────────────────

export interface KeywordPlace {
  locationCode: number;
  languageCode: string;
}

export interface LabsCallRequest {
  id: LabsCallId;
  /** Libellé du compteur de dépense (ex. « kw_labs_keyword_ideas »). */
  service: string;
  /** Chemin sous `/v3` (voir `LABS_CALLS[].endpoint`). */
  path: string;
  /** Un élément de la tâche DataForSEO (le runner l'enveloppe dans un tableau). */
  body: unknown;
  /** Estimation prudente, vérifiée contre le plafond AVANT l'envoi. */
  estimatedUsd: number;
}

export interface LabsCallResponse {
  /** Premier élément de `tasks[0].result` ; `undefined` si la réponse n'en contient pas. */
  result: unknown;
  /** Coût réel annoncé par DataForSEO, à défaut l'estimation (comme le client existant). */
  costUsd: number;
  taskId: string | null;
}

/** Même transport, même compteur, même plafond que le client DataForSEO existant. */
export interface LabsRunner {
  /** Lève `DataForSeoCapReachedError` (rien n'est envoyé), `DataForSeoApiError` (réseau, API) ou `DataForSeoNotConfiguredError`. */
  call(request: LabsCallRequest): Promise<LabsCallResponse>;
}

// ─────────────────────────────────────────────────────────────
// Client des appels de la recherche de mots-clés
// ─────────────────────────────────────────────────────────────

export interface Billed<T> {
  data: T;
  /** Dépense réelle de l'appel, en dollars. */
  costUsd: number;
}

/** Trafic estimé d'une page. Chiffre inconnu : null (jamais 0). */
export interface PageMetric {
  url: string;
  estimatedTraffic: number | null;
  keywordsCount: number | null;
}

/** Appel Labs qui sert une recherche d'idées (voir `IDEAS_MODE_CALL` de cost.ts). */
export type IdeasProviderCall = "keyword_ideas" | "related_keywords" | "keyword_suggestions";

export interface IdeasProviderRequest extends KeywordPlace {
  /** Mot-clé de départ, normalisé. */
  seed: string;
  call: IdeasProviderCall;
  /** Mode « questions » : filtre envoyé à Labs sur les mots interrogatifs (`QUESTION_WORDS`). */
  questionsOnly?: boolean;
  /** 1 à `IDEAS_MAX_LIMIT`. */
  limit: number;
}

/** Idées brutes du fournisseur (aucun filtre local de mode) et total disponible chez lui. */
export interface IdeasProviderResult {
  ideas: KeywordIdea[];
  total: number;
}

export interface KeywordLabsClient {
  /** Fiche d'un mot-clé : `trafficPotential` est toujours null ici (il vient du n° 1 de la page de résultats). */
  overview(p: KeywordPlace & { keyword: string }): Promise<Billed<KeywordOverview>>;
  /** 10 premiers résultats naturels ; `estimatedTraffic` et `keywordsCount` sont nuls ici (voir `pageMetrics`). */
  serpTop10(p: KeywordPlace & { keyword: string }): Promise<Billed<SerpOverviewRow[]>>;
  /** Trafic estimé de pages, en une requête par lot (bulk_traffic_estimation). */
  pageMetrics(p: KeywordPlace & { urls: string[] }): Promise<Billed<PageMetric[]>>;
  /** Nombre exact de mots-clés d'une page (ranked_keywords, une ligne demandée) ; null si inconnu. */
  rankedKeywordCount(p: KeywordPlace & { url: string }): Promise<Billed<number | null>>;
  ideas(p: IdeasProviderRequest): Promise<Billed<IdeasProviderResult>>;
}

// ─────────────────────────────────────────────────────────────
// Cache (SeoLabsCache)
// ─────────────────────────────────────────────────────────────

export interface KeywordCacheEntry {
  /** Charge utile déjà décodée (JSON). */
  payload: unknown;
  itemCount: number;
  collectedAt: Date;
}

export interface KeywordCacheStore {
  /** null si absent OU si la charge utile est illisible. */
  get(kind: string, target: string, locationCode: number, languageCode: string): Promise<KeywordCacheEntry | null>;
  put(kind: string, target: string, locationCode: number, languageCode: string, entry: KeywordCacheEntry): Promise<void>;
}

// ─────────────────────────────────────────────────────────────
// Moteur : enveloppe des réponses
// ─────────────────────────────────────────────────────────────

/**
 *  - `ready`          : les données sont disponibles (cache valide, ou appel exécuté à l'instant) ;
 *  - `needs_call`     : il faut un appel payant (devis dans `estimateUsd`) ;
 *  - `not_configured` : identifiants DataForSEO absents ;
 *  - `cap_reached`    : le devis dépasse ce qu'il reste du plafond mensuel.
 */
export type KeywordRunStatus = "ready" | "needs_call" | "not_configured" | "cap_reached";

export interface KeywordCostPart {
  label: string;
  usd: number;
}

export interface KeywordEnvelope<T> {
  status: KeywordRunStatus;
  data: T | null;
  /** `data` vient du cache (aucun appel fait par cette requête). */
  fromCache: boolean;
  /** `data` a moins de 30 jours. */
  fresh: boolean;
  /** Date de collecte la plus ancienne des données (ISO) ; null si aucune. */
  collectedAt: string | null;
  /** Jour de collecte « AAAA-MM-JJ » (UTC) pour l'écran : « données du 2026-10-22 » ; null si aucune. */
  dataDate: string | null;
  /** Fin de validité du cache (collectedAt + 30 jours) ; null si aucune donnée. */
  expiresAt: string | null;
  /**
   * Devis, en dollars : l'appel nécessaire (appels manquants ou périmés). Quand tout est en cache valide, coût d'un
   * rappel complet (bouton « Actualiser »).
   */
  estimateUsd: number;
  estimateParts: KeywordCostPart[];
  /** Coût réellement facturé par CETTE requête ; null si aucun appel n'a été fait (GET, cache). */
  chargedUsd: number | null;
  spend: SpendStatus;
  /** Phrase française (cause et action) pour les états non `ready` ; null sinon. */
  message: string | null;
}

// ─────────────────────────────────────────────────────────────
// Moteur : demandes
// ─────────────────────────────────────────────────────────────

/** Valeur commune des demandes : `execute` faux = lecture du cache et devis, jamais d'appel facturé. */
export interface EngineRunOptions {
  /** Vrai : exécute les appels manquants (après confirmation du devis par l'utilisateur). */
  execute: boolean;
  /** Vrai : refait les appels même si le cache est valide (« forcer », coût affiché). Sans effet si `execute` est faux. */
  refresh: boolean;
  /**
   * Garde-fou : si l'estimation actuelle dépasse ce montant, rien n'est exécuté (la route répond 409 « le coût a changé »).
   * Absent : pas de garde-fou.
   */
  maxCostUsd?: number;
}

export interface CardRequest extends EngineRunOptions, KeywordSearchParams {}

/** Fiche complète : chiffres du mot-clé (dont le potentiel de trafic) et dix premiers résultats. */
export interface KeywordCard {
  overview: KeywordOverview;
  serp: KeywordSerpOverview;
}

/**
 * Profondeur d'une lecture des dix premiers résultats (chaque niveau contient le précédent, et se complète sans refaire
 * les appels déjà payés) :
 *  - `urls`    : adresses, domaines et titres seulement (suffit à comparer des pages) ;
 *  - `traffic` : + trafic estimé et nombre de mots-clés de chaque page (bulk_traffic_estimation) ;
 *  - `counts`  : + nombre exact de mots-clés des pages que le niveau précédent ne renseigne pas (ranked_keywords, une
 *    requête par page, comptée dans le devis).
 */
export type SerpDetail = "urls" | "traffic" | "counts";

export const SERP_DETAIL_ORDER: Record<SerpDetail, number> = { urls: 0, traffic: 1, counts: 2 };

export interface SerpRequest extends EngineRunOptions, KeywordSearchParams {
  /** Défaut : `traffic`. */
  detail?: SerpDetail;
}

/** Fiche chiffrée seule (volume, difficulté, intention...) : un seul appel, `trafficPotential` nul. */
export interface OverviewRequest extends EngineRunOptions, KeywordSearchParams {}

export interface IdeasEngineRequest extends EngineRunOptions, KeywordSearchParams {
  mode: IdeaMode;
  /** 1 à `IDEAS_MAX_LIMIT` (défaut `IDEAS_DEFAULT_LIMIT`) : demandé à Labs et inclus dans la cible du cache. */
  limit?: number;
}

export interface KeywordEngine {
  overview(request: OverviewRequest): Promise<KeywordEnvelope<KeywordOverview>>;
  card(request: CardRequest): Promise<KeywordEnvelope<KeywordCard>>;
  serp(request: SerpRequest): Promise<KeywordEnvelope<KeywordSerpOverview>>;
  /** Idées déjà filtrées par le mode (large, expression, exacte, questions) : `ideas` n'est jamais tronqué ici. */
  ideas(request: IdeasEngineRequest): Promise<KeywordEnvelope<KeywordIdeasResult>>;
}

/** Dépendances du moteur : les tests en fournissent des simulées (aucun réseau, aucune base). */
export interface KeywordEngineDeps {
  /** null = identifiants DataForSEO absents. */
  client: KeywordLabsClient | null;
  cache: KeywordCacheStore;
  /** Compteur de dépense DataForSEO (le plafond se lit dessus). */
  ledger: SpendLedger;
  now?: () => Date;
  /** Plafond mensuel en dollars (défaut : `DATAFORSEO_MONTHLY_CAP_USD`). */
  capUsd?: number;
}
