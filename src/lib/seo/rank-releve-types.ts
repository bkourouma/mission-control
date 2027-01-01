import type { RankDevice } from "@/lib/seo/rank-types";

/**
 * Contrat du « relevé à la demande » des positions et de l'état des relevés (lot 2). Types et constantes PURS : partagés par la
 * collecte (worker), la route `/api/seo/[siteId]/positions/releve` et les composants de l'écran. Aucun accès base ni réseau ici.
 *
 * Choix de conception (à garder à jour si on les change) :
 *  - Un relevé à la demande réutilise la FILE STANDARD (priority 1, 0,0066 $ par tâche à la profondeur 100). La file prioritaire
 *    (facturée le double) n'est jamais utilisée. Le résultat arrive donc en quelques minutes (parfois plus) : le worker relit les
 *    résultats toutes les minutes tant qu'un relevé à la demande est en attente (voir `onDemandTick` du worker).
 *  - Cohabitation avec l'unicité (keywordId, device, locationCode, weekStart) : le relevé à la demande MET À JOUR la ligne de la
 *    semaine (nouveau `checkedAt`, nouvelle position, nouveaux résultats). Il n'ajoute pas de ligne : l'historique reste
 *    hebdomadaire (un point par semaine = le plus récent). Son étiquette de tâche porte le suffixe `:od` (voir ON_DEMAND_TAG_SUFFIX)
 *    pour avoir son propre marqueur « en cours » sans être confondue avec le relevé hebdomadaire planifié.
 *  - L'état (demandes, résultats, échecs) est un JOURNAL dans `DataForSeoSpend` (service « serp_event », coût 0), sans migration :
 *    même principe que les marqueurs « serp_pending ». Voir rank-events.ts.
 */

/** Nombre maximal de mots-clés par demande. */
export const ON_DEMAND_MAX_KEYWORDS = 10;
/** Un mot-clé relevé (n'importe comment) depuis moins longtemps n'est pas relevé à nouveau à la demande (anti double paiement). */
export const ON_DEMAND_MIN_INTERVAL_MS = 60 * 60_000;
/** Suffixe de l'étiquette d'une tâche à la demande : `acc:<keywordId>:<d|m>:<lieu>:<lundi>:od`. */
export const ON_DEMAND_TAG_SUFFIX = ":od";
/** Suffixe de l'étiquette d'une tâche de confirmation automatique bornée : `acc:<keywordId>:<d|m>:<lieu>:<lundi>:cf`. */
export const CONFIRM_TAG_SUFFIX = ":cf";
/** Service du journal d'événements dans DataForSeoSpend. */
export const RANK_EVENT_SERVICE = "serp_event";
/** Durée de conservation du journal. */
export const RANK_EVENT_RETENTION_DAYS = 30;
/** Nombre de demandes récentes renvoyées par la route d'état. */
export const RUNS_SHOWN = 5;
/** Un échec hebdomadaire est « récent » pendant ce délai. */
export const FAILURE_RECENT_MS = 24 * 3_600_000;

// ─────────────────────────────────────────────────────────────
// Journal
// ─────────────────────────────────────────────────────────────

/** Origine d'un échec. `task` : relevé à la demande que DataForSEO n'a pas su exécuter ou a perdu (aucun résultat reçu, il peut être redemandé). */
export type FailureSource = "ingest" | "post" | "list" | "expired" | "task";

/** Événements du journal (messages en français, sans identifiant ni clé). `at` = date ISO. */
export type RankEvent =
  | { type: "request"; siteId: string; at: string; device: RankDevice; tags: string[]; estimatedUsd: number }
  | { type: "done"; siteId: string | null; at: string; tag: string; checkedAt: string; /** Précision à afficher, par exemple une chute non appliquée. */ message?: string }
  | { type: "failure"; siteId: string | null; at: string; tag: string | null; source: FailureSource; message: string; onDemand: boolean };

/** Événement relu, avec l'identifiant de sa ligne (sert d'identifiant de demande pour `request`). */
export type StoredRankEvent = RankEvent & { id: number };

// ─────────────────────────────────────────────────────────────
// Demande de relevé (POST)
// ─────────────────────────────────────────────────────────────

export interface OnDemandRequestBody {
  /** 1 à ON_DEMAND_MAX_KEYWORDS identifiants de mots-clés suivis du site. */
  keywordIds: string[];
  device: RankDevice;
  /** Vrai : calcule l'estimation et les refus sans rien envoyer, rien écrire, rien facturer. */
  dryRun?: boolean;
}

export type RefusalReason =
  | "cap" // plafond mensuel : pas assez de budget restant
  | "already_pending" // relevé déjà en cours (hebdomadaire ou à la demande)
  | "recent" // déjà relevé depuis moins de ON_DEMAND_MIN_INTERVAL_MS
  | "no_location" // pays inconnu : aucun lieu à interroger
  | "not_found" // mot-clé inconnu, d'un autre site ou non suivi
  | "rejected" // refusé par DataForSEO à l'envoi
  | "send_error"; // envoi impossible (réseau, erreur DataForSEO)

export interface OnDemandAccepted {
  keywordId: string;
  query: string;
  /** Appareil de la tâche (posé seulement quand la demande fournit `devices`). */
  device?: RankDevice;
}

export interface OnDemandRefused {
  keywordId: string;
  /** null si le mot-clé est introuvable. */
  query: string | null;
  reason: RefusalReason;
  /** Message français lisible. */
  message: string;
  /** Appareil refusé (posé seulement quand la demande fournit `devices`). */
  device?: RankDevice;
}

export interface BudgetInfo {
  month: string;
  spentUsd: number;
  capUsd: number;
  remainingUsd: number;
  paused: boolean;
}

export interface OnDemandResponse {
  dryRun: boolean;
  /** Vrai si au moins un relevé a été réellement envoyé (toujours faux en dryRun). */
  launched: boolean;
  /** Identifiant de la demande (journal), null en dryRun ou si rien n'a été envoyé. */
  runId: string | null;
  /** Coût estimé d'un relevé (file standard, top 100). */
  unitCostUsd: number;
  /** Coût estimé des relevés acceptés. */
  estimatedUsd: number;
  budget: BudgetInfo;
  accepted: OnDemandAccepted[];
  refused: OnDemandRefused[];
  /** Phrase de synthèse en français. */
  message: string;
  /** Nombre de tâches acceptées (mots-clés x appareils) ; posé seulement quand la demande fournit `devices`. */
  tasks?: number;
  /** Appareils demandés (ordinateur puis mobile) ; posé seulement quand la demande fournit `devices`. */
  devices?: RankDevice[];
}

// ─────────────────────────────────────────────────────────────
// État (GET)
// ─────────────────────────────────────────────────────────────

export interface KeywordOption {
  id: string;
  query: string;
  /** Le pays est connu : le mot-clé peut être relevé. */
  hasPlace: boolean;
  /** Dernier relevé DataForSEO par appareil (date ISO du `checkedAt`), null si jamais relevé. */
  lastCheckedAt: Record<RankDevice, string | null>;
}

/** Résultat d'un mot-clé dans une demande. */
export type ItemState = "running" | "done" | "failed";
export type RunStatus = "running" | "success" | "failed" | "partial";

export interface ReleveRunItem {
  keywordId: string;
  query: string;
  state: ItemState;
  /** Date ISO du relevé (SERP) quand state = done. */
  checkedAt: string | null;
  /** Échec, dernière tentative en échec d'un relevé encore en cours (nouvelle tentative automatique), ou précision d'un relevé terminé. */
  message: string | null;
}

export interface ReleveRun {
  id: string;
  requestedAt: string;
  device: RankDevice;
  estimatedUsd: number;
  status: RunStatus;
  /** Date ISO de fin (dernier résultat ou échec) quand status != running. */
  finishedAt: string | null;
  items: ReleveRunItem[];
  /** Synthèse française : « 3 sur 3 relevés terminés », « échec : … », etc. */
  message: string;
}

export interface WeeklyFailure {
  at: string;
  /** Mot-clé concerné si connu. */
  query: string | null;
  message: string;
}

export type WeeklyStatus = "idle" | "running" | "success" | "partial" | "failed";

export interface WeeklyState {
  status: WeeklyStatus;
  weekStart: string;
  expected: number;
  collected: number;
  pending: number;
  missing: number;
  lastCheckedAt: string | null;
  /** Échecs récents (24 h) dont le relevé n'a pas été refait depuis, au plus 5, du plus récent au plus ancien. */
  failures: WeeklyFailure[];
  message: string;
}

export interface RelevesState {
  configured: boolean;
  budget: BudgetInfo;
  unitCostUsd: number;
  keywords: KeywordOption[];
  /** Demandes à la demande récentes (RUNS_SHOWN au plus), la plus récente d'abord. */
  runs: ReleveRun[];
  weekly: WeeklyState;
}
