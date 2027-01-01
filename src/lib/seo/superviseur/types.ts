/**
 * Contrat partagé du superviseur SEO : les lots de passage, de suivi des PR, d'intégration et d'écran en dépendent.
 * Référence : docs/ARCHITECTURE.md, section « Superviseur SEO (boîte de réception unique) ».
 *
 * Les valeurs énumérées sont stockées en texte dans la base (convention du module SEO) ; leurs listes vivent ici.
 */

// ── Sources, priorités, efforts, types d'action ──────────────

export const RECOMMENDATION_SOURCES = ["AUDIT", "ALERT", "IDEA", "AGENT", "SEARCH_CONSOLE", "POSITIONS", "SUPERVISOR", "BACKLINKS", "AI_VISIBILITY", "CHAT"] as const;
export type RecommendationSource = (typeof RECOMMENDATION_SOURCES)[number];

export const RECOMMENDATION_PRIORITIES = ["HIGH", "MEDIUM", "LOW"] as const;
export type RecommendationPriority = (typeof RECOMMENDATION_PRIORITIES)[number];

export const RECOMMENDATION_EFFORTS = ["SMALL", "MEDIUM", "LARGE"] as const;
export type RecommendationEffort = (typeof RECOMMENDATION_EFFORTS)[number];

export const RECOMMENDATION_KINDS = ["CODE", "WORDPRESS_DRAFT", "EXTERNAL_MANUAL", "EXTERNAL_AUTO"] as const;
export type RecommendationKind = (typeof RECOMMENDATION_KINDS)[number];

// ── Statuts ──────────────────────────────────────────────────

export const RECOMMENDATION_STATUSES = [
  "PROPOSED",
  "APPROVED",
  "IN_PROGRESS",
  "PR_OPEN",
  "INTEGRATED",
  "READY_TO_MERGE",
  "VERIFYING",
  "MERGED",
  "DEPLOYING",
  "DONE",
  "DISMISSED",
  "FAILED",
  "RESOLVED",
  "ROLLED_BACK",
] as const;
export type RecommendationStatus = (typeof RECOMMENDATION_STATUSES)[number];

/**
 * Statuts qu'un nouveau passage ne rouvre jamais et dont il ne rafraîchit pas le texte (dont MERGED, DEPLOYING et ROLLED_BACK : modification fusionnée ou annulée après sa mise en ligne). RESOLVED n'en fait PAS partie :
 * une recommandation résolue d'elle-même est rouverte (RESOLVED → PROPOSED) si le problème réapparaît.
 */
export const CLOSED_STATUSES: readonly RecommendationStatus[] = ["DISMISSED", "DONE", "MERGED", "DEPLOYING", "ROLLED_BACK"];
/** Statuts dont un nouveau dépôt rafraîchit le texte : PROPOSED, et RESOLVED qui est alors rouverte en PROPOSED. */
export const REFRESHABLE_STATUSES: readonly RecommendationStatus[] = ["PROPOSED", "RESOLVED"];
/** Statuts « en cours » : approuvée, exécutée, en attente de fusion ou en cours de vérification (VERIFYING sert aussi de verrou). */
export const ACTIVE_STATUSES: readonly RecommendationStatus[] = ["APPROVED", "IN_PROGRESS", "PR_OPEN", "INTEGRATED", "READY_TO_MERGE", "VERIFYING"];
/** Statuts réservés aux recommandations de type CODE (elles seules passent par une pull request). */
export const PULL_REQUEST_STATUSES: readonly RecommendationStatus[] = [
  "PR_OPEN",
  "INTEGRATED",
  "READY_TO_MERGE",
  "VERIFYING",
  "MERGED",
  "DEPLOYING",
  "ROLLED_BACK",
];

// ── Suivi de la PR, de la CI et de l'intégration ─────────────

export const PR_STATES = ["OPEN", "MERGED", "CLOSED"] as const;
export type PrState = (typeof PR_STATES)[number];

export const CI_STATES = ["PENDING", "SUCCESS", "FAILURE", "NONE"] as const;
export type CiState = (typeof CI_STATES)[number];

export const REVIEW_STATES = ["NONE", "REVIEW_REQUIRED", "APPROVED", "CHANGES_REQUESTED"] as const;
export type ReviewState = (typeof REVIEW_STATES)[number];

/** État de la correction automatique de la CI (relais : fiche de la PR). */
export const FIX_STATES = ["NONE", "QUEUED", "RUNNING", "SUCCEEDED", "FAILED", "EXHAUSTED"] as const;
export type FixState = (typeof FIX_STATES)[number];

export const INTEGRATION_STATES = ["PENDING", "MERGED", "CONFLICT", "BUILD_FAILED", "PREVIEW_READY", "PREVIEW_FAILED"] as const;
export type IntegrationState = (typeof INTEGRATION_STATES)[number];

// ── Journaux ─────────────────────────────────────────────────

export const ACTION_RUN_STATUSES = ["RUNNING", "SUCCEEDED", "FAILED", "CANCELLED"] as const;
export type ActionRunStatus = (typeof ACTION_RUN_STATUSES)[number];

export const PASS_TRIGGERS = ["AUTO", "MANUAL", "EVENT"] as const;
export type PassTrigger = (typeof PASS_TRIGGERS)[number];

/**
 * Début de `lastError` d'une recommandation RESOLVED quand Claude a conclu explicitement, avec le marqueur « RIEN À MODIFIER : » de la
 * consigne, qu'il n'y avait rien à modifier (retour-run.ts). Sert de marqueur : pendant `NO_CHANGE_GUARD_DAYS` jours après la dernière
 * exécution, un nouveau passage du superviseur ne la rouvre PAS d'office (store.ts), sinon l'autopilote la ferait relancer en boucle.
 * Une rouverture à la main reste possible.
 */
export const NO_CHANGE_PREFIX = "Aucune modification nécessaire";
/** Début de `lastError` d'une RESOLVED quand Claude n'a rien modifié SANS donner le marqueur : constat sans garde, rouverte comme toute RESOLVED. */
export const NO_CHANGE_UNCONFIRMED_PREFIX = "Aucune modification faite";
/** Durée de la garde de réouverture d'une RESOLVED « rien à modifier », comptée depuis sa dernière exécution. */
export const NO_CHANGE_GUARD_DAYS = 30;

// ── Constantes et plafonds ───────────────────────────────────

/** Taille maximale du journal d'une exécution (SeoActionRun.log), en caractères. */
export const ACTION_LOG_MAX_CHARS = 20_000;
/** Longueur maximale du motif d'un rejet (SeoRecommendation.dismissReason). */
export const DISMISS_REASON_MAX_CHARS = 500;
/** Taille maximale des erreurs d'un passage (SeoSupervisorPass.errors) et de lastError, en caractères. */
export const ERRORS_MAX_CHARS = 4_000;
/** Longueur maximale d'un titre, d'un détail et d'un motif stockés. */
export const TITLE_MAX_CHARS = 200;
export const DETAIL_MAX_CHARS = 4_000;
export const RATIONALE_MAX_CHARS = 2_000;

/** Budget du mois par site (dollars) quand aucun réglage de pilote automatique n'existe ; sinon SeoAutopilot.monthlyBudgetUsd. */
export const SUPERVISOR_DEFAULT_MONTHLY_BUDGET_USD = 15;
/** Pull requests ouvertes au plus par dépôt quand aucun réglage de pilote automatique n'existe ; sinon SeoAutopilot.maxOpenPrs. */
export const SUPERVISOR_DEFAULT_MAX_OPEN_PRS = 5;
/** Nouvelles recommandations au plus par site et par passage (évite d'inonder la boîte de réception). */
export const SUPERVISOR_MAX_NEW_PER_SITE_PASS = 30;
/** Période du passage horaire et du suivi des PR, en millisecondes. */
export const SUPERVISOR_PASS_INTERVAL_MS = 3_600_000;
export const PR_FOLLOW_INTERVAL_MS = 10 * 60_000;
/** Corrections de CI demandées par le dashboard (runs PR_FIX) au plus par pull request ; aligné sur MC_PR_FIX_MAX_ATTEMPTS du relais. */
export const SUPERVISOR_PR_FIX_MAX_ATTEMPTS = 2;

/** Branche d'intégration par défaut (ProjectRepo.integrationBranch vide) : toujours préfixée « claude/ », jamais la branche par défaut. */
export const DEFAULT_INTEGRATION_BRANCH = "claude/integration";
export const DEFAULT_INSTALL_COMMAND = "npm ci";
export const DEFAULT_BUILD_COMMAND = "npm run build";
export const DEFAULT_START_COMMAND = "npm run start";

// ── Libellés français (vouvoiement dans les textes visibles) ──

export const SOURCE_LABELS: Record<RecommendationSource, string> = {
  AUDIT: "Audit technique",
  ALERT: "Alerte",
  IDEA: "Idée",
  AGENT: "Agent SEO",
  SEARCH_CONSOLE: "Search Console",
  POSITIONS: "Positions",
  SUPERVISOR: "Superviseur",
  BACKLINKS: "Backlinks",
  AI_VISIBILITY: "Visibilité IA (API)",
  CHAT: "Discussion (chat)",
};

export const PRIORITY_LABELS: Record<RecommendationPriority, string> = { HIGH: "Haute", MEDIUM: "Moyenne", LOW: "Basse" };

export const EFFORT_LABELS: Record<RecommendationEffort, string> = { SMALL: "Petit", MEDIUM: "Moyen", LARGE: "Grand" };

export const KIND_LABELS: Record<RecommendationKind, string> = {
  CODE: "Modification du site (pull request)",
  WORDPRESS_DRAFT: "Brouillon WordPress",
  EXTERNAL_MANUAL: "Action à faire vous-même",
  EXTERNAL_AUTO: "Action externe automatique",
};

export const STATUS_LABELS: Record<RecommendationStatus, string> = {
  PROPOSED: "À examiner",
  APPROVED: "Approuvée",
  IN_PROGRESS: "En cours",
  PR_OPEN: "Pull request ouverte",
  INTEGRATED: "Intégrée pour le test",
  READY_TO_MERGE: "Prête à fusionner",
  VERIFYING: "Vérification en cours",
  MERGED: "Fusionnée",
  DEPLOYING: "Mise en ligne en cours",
  DONE: "Terminée",
  DISMISSED: "Rejetée",
  FAILED: "En échec",
  RESOLVED: "Résolue d'elle-même",
  ROLLED_BACK: "Annulée après la mise en ligne",
};

export const PR_STATE_LABELS: Record<PrState, string> = { OPEN: "Ouverte", MERGED: "Fusionnée", CLOSED: "Fermée" };

export const CI_STATE_LABELS: Record<CiState, string> = {
  PENDING: "Contrôles en cours",
  SUCCESS: "Contrôles réussis",
  FAILURE: "Contrôles en échec",
  NONE: "Aucun contrôle",
};

export const INTEGRATION_STATE_LABELS: Record<IntegrationState, string> = {
  PENDING: "En attente d'intégration",
  MERGED: "Intégrée à la branche de test",
  CONFLICT: "Conflit avec les autres modifications",
  BUILD_FAILED: "La construction du site a échoué",
  PREVIEW_READY: "Site de test disponible",
  PREVIEW_FAILED: "Le site de test n'a pas démarré",
};

export const ACTION_RUN_STATUS_LABELS: Record<ActionRunStatus, string> = {
  RUNNING: "En cours",
  SUCCEEDED: "Réussie",
  FAILED: "Échouée",
  CANCELLED: "Annulée",
};

export const PASS_TRIGGER_LABELS: Record<PassTrigger, string> = { AUTO: "Automatique", MANUAL: "À la demande", EVENT: "Sur événement" };

// ── Données ──────────────────────────────────────────────────

/** Une recommandation telle que le superviseur la manipule (dates en objets Date, valeurs énumérées typées). */
export interface Recommendation {
  id: string;
  siteId: string;
  source: RecommendationSource;
  sourceRef: string | null;
  fingerprint: string;
  title: string;
  detail: string;
  rationale: string;
  pageUrl: string | null;
  priority: RecommendationPriority;
  effort: RecommendationEffort;
  kind: RecommendationKind;
  status: RecommendationStatus;
  claudeRunId: string | null;
  prUrl: string | null;
  prNumber: number | null;
  prState: PrState | null;
  ciState: CiState | null;
  /** Revue de la PR (suivi des PR) ; null tant qu'aucun instantané n'est reçu. */
  reviewState?: ReviewState | null;
  /** La PR est en conflit avec sa branche cible ; null si inconnu. */
  hasConflicts?: boolean | null;
  /** Correction automatique de la CI ; null si inconnu. */
  fixState?: FixState | null;
  integrationState: IntegrationState | null;
  previewUrl: string | null;
  /** Branche d'intégration où la PR a été réunie pour le test. */
  integrationBranch: string | null;
  /** Commit de tête de la PR au dernier essai ; null s'il n'a jamais été transmis (ancien relais). À comparer au commit de tête actuel. */
  integrationSha: string | null;
  lastError: string | null;
  /** Motif saisi au rejet (500 caractères au plus) ; effacé quand la recommandation est rouverte. */
  dismissReason: string | null;
  seenCount: number;
  firstSeenAt: Date;
  lastSeenAt: Date;
  decidedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Ce qu'une source dépose dans la boîte de réception ; l'empreinte se calcule à partir de `siteId`, `source` et `key`. */
export interface RecommendationCandidate {
  siteId: string;
  source: RecommendationSource;
  /** Clé propre à la source (règle + sujet, type de contrôle + page…) ; normalisée par `fingerprintOf`. */
  key: string;
  sourceRef?: string | null;
  title: string;
  detail?: string;
  rationale?: string;
  pageUrl?: string | null;
  priority?: RecommendationPriority;
  effort?: RecommendationEffort;
  kind?: RecommendationKind;
}

/** Résultat d'un passage du superviseur. */
export interface SupervisorPassResult {
  /** Identifiant du SeoSupervisorPass écrit ; null quand rien n'a été enregistré. */
  passId: string | null;
  trigger: PassTrigger;
  sitesChecked: number;
  newRecommendations: number;
  updatedRecommendations: number;
  errors: string[];
}

/** Résultat d'un tour de suivi des pull requests. */
export interface PullRequestFollowResult {
  /** Recommandations examinées. */
  checked: number;
  /** Recommandations dont le suivi ou le statut a changé. */
  updated: number;
  errors: string[];
}

export interface RunSupervisorPassOptions {
  trigger?: PassTrigger;
  /** Limite le passage à ces sites (identifiants Site) ; tous les sites non archivés si absent. */
  siteIds?: readonly string[];
  /** Horloge injectable pour les tests. */
  now?: Date;
}
