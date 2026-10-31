import type { Recommendation, RecommendationKind, RecommendationStatus } from "../types";

/**
 * Contrat interne des exécuteurs du superviseur SEO (lot 3). Un exécuteur par type de recommandation (`kind`).
 * Les règles absolues de docs/ARCHITECTURE.md (« Frontière production ») s'appliquent à tous : jamais de publication WordPress en ligne,
 * jamais de poussée hors `claude/*`, jamais de déploiement, aucun secret dans le journal.
 */

/** Le site du module SEO (table Site) tel que les exécuteurs en ont besoin. */
export interface ExecSite {
  id: string;
  name: string;
  domain: string;
  /** Pont vers `ClaudeRun.siteId`, `ProjectRepo.siteId` et `SeoAutopilot.siteId` (identifiant Umami). */
  umamiWebsiteId: string | null;
  gscProperty: string | null;
  archivedAt: Date | null;
}

/** Ce que reçoit un exécuteur pour s'exécuter, après prise du verrou (la recommandation est alors IN_PROGRESS). */
export interface ExecContext {
  rec: Recommendation;
  site: ExecSite;
  /** Identifiant du SeoActionRun ouvert pour cette exécution. */
  actionRunId: string;
  /** Ajoute une ligne horodatée au journal de l'exécution (masquée et bornée par `journal.ts`). */
  log: (line: string) => Promise<void>;
  now: () => Date;
  /** Qui a demandé l'application (voir `ApplyOrigin`) ; absent = une personne. */
  origin?: ApplyOrigin;
}

/**
 * Résultat d'une exécution réussie.
 * - `done` : la recommandation passe à DONE, l'exécution est SUCCEEDED (WORDPRESS_DRAFT envoyé, relevé mis en file).
 * - `waiting` : la recommandation reste IN_PROGRESS. L'exécution est SUCCEEDED, sauf si `keepActionRunOpen` (CODE : elle reste RUNNING
 *   jusqu'à la fin du run Claude, voir `retour-run.ts`, qui la clôt avec le coût du run).
 */
export type ExecOutcome =
  | { type: "done"; summary: string; costUsd?: number | null }
  | { type: "waiting"; summary: string; costUsd?: number | null; keepActionRunOpen?: boolean };

/** Un prérequis manque (dépôt non relié, WordPress non relié…) : exécution FAILED, recommandation FAILED, réponse 422. */
export class PrerequisManquant extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PrerequisManquant";
  }
}

/** Un plafond est atteint : rien n'est lancé, la recommandation reste APPROVED, exécution CANCELLED, réponse 422. */
export class PlafondAtteint extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlafondAtteint";
  }
}

/** Une exécution précédente tourne encore (run Claude en file ou en cours) : rien n'est relancé, réponse 409. */
export class DejaEnCours extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DejaEnCours";
  }
}

export interface Executor {
  kind: RecommendationKind;
  /**
   * Vrai : `applyRecommendation` rend la main dès l'exécution ouverte (statut IN_PROGRESS) et laisse `run` finir en tâche de fond
   * (rédaction IA + envoi : plusieurs minutes). Faux : la réponse porte le statut final.
   */
  background?: boolean;
  /**
   * Contrôles AVANT la prise du verrou (et rejoués juste après), sans effet de bord : lève `PrerequisManquant`, `PlafondAtteint` ou `DejaEnCours` (jamais d'autre erreur
   * attendue ; une erreur inattendue est traitée comme un échec).
   */
  check(rec: Recommendation, site: ExecSite): Promise<void>;
  /** Exécute. Toute erreur levée → exécution FAILED et recommandation FAILED avec le message (français, sans secret). */
  run(ctx: ExecContext): Promise<ExecOutcome>;
}

/** Refus d'une application, avec le code HTTP que la route renvoie. */
export class ApplyError extends Error {
  constructor(
    readonly httpStatus: 404 | 409 | 422,
    /** Code stable lisible par l'écran. */
    readonly code: "INTROUVABLE" | "DEJA_EN_COURS" | "STATUT_REFUSE" | "PREREQUIS_MANQUANT" | "PLAFOND_ATTEINT" | "TYPE_REFUSE",
    message: string,
    /** Exécution journalisée pour ce refus, s'il y en a une. */
    readonly actionRunId: string | null = null,
  ) {
    super(message);
    this.name = "ApplyError";
  }
}

export interface ApplyResult {
  ok: true;
  recommendation: Recommendation;
  status: RecommendationStatus;
  actionRunId: string;
  /** Se résout à la fin de l'exécution (utile aux tests ; la route ne l'attend pas pour un exécuteur `background`). Ne rejette jamais. */
  completion: Promise<void>;
}

/** Origine d'une application : une personne (clic « Appliquer », défaut) ou l'autopilote (approbation automatique). */
export type ApplyOrigin = "AUTOPILOT" | "HUMAN";

export interface ApplyOptions {
  /** Qui demande l'application ; `HUMAN` par défaut. Tracé dans le journal d'exécution ; une modification du site demandée par l'autopilote marque son run Claude comme automatique. */
  origin?: ApplyOrigin;
  /** Exécuteurs de remplacement (tests : dépendances injectées). */
  executors?: Partial<Record<RecommendationKind, Executor>>;
  now?: () => Date;
}

/** Statuts depuis lesquels « Appliquer » est accepté (FAILED = réessayer). */
export const APPLICABLE_STATUSES: readonly RecommendationStatus[] = ["PROPOSED", "APPROVED", "FAILED"];
