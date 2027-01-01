/**
 * Contrat partagé de l'autopilote SEO (autonomie complète) : tous les modules de l'autopilote en dépendent.
 * Référence : docs/ARCHITECTURE.md, section « Autopilote SEO (autonomie complète) ».
 *
 * Les valeurs énumérées sont stockées en texte dans la base (convention du module SEO) ; leurs listes vivent ici.
 * Les types de recommandation, de source, de priorité et d'effort sont ceux du superviseur (`../superviseur/types.ts`) : l'autopilote
 * réutilise le superviseur, il ne le remplace pas.
 */
import type {
  Recommendation,
  RecommendationEffort,
  RecommendationKind,
  RecommendationPriority,
  RecommendationSource,
} from "../superviseur/types";

// ── Authentification de l'IA et budget ───────────────────────

/** Réglage : API seule, abonnement seul, ou API puis abonnement à la date `apiUntil` (ou à l'épuisement du plafond). */
export const AUTH_MODES = ["API", "SUBSCRIPTION", "API_THEN_SUBSCRIPTION"] as const;
export type AuthMode = (typeof AUTH_MODES)[number];

/** Mode réellement utilisé pour un run : décidé par le dashboard à la prise du run (`ClaudeRun.authMode`). */
export const RESOLVED_AUTH_MODES = ["API", "SUBSCRIPTION"] as const;
export type ResolvedAuthMode = (typeof RESOLVED_AUTH_MODES)[number];

/** Pourquoi le mode résolu est celui-là (journal et écran). */
export const AUTH_DECISION_REASONS = ["FIXED_API", "FIXED_SUBSCRIPTION", "API_BEFORE_DATE", "DATE_REACHED", "API_BUDGET_EXHAUSTED"] as const;
export type AuthDecisionReason = (typeof AUTH_DECISION_REASONS)[number];

export interface AuthDecision {
  mode: ResolvedAuthMode;
  reason: AuthDecisionReason;
}

/** Date (UTC, AAAA-MM-JJ) de fin du crédit API offert : bascule par défaut sur l'abonnement. */
export const DEFAULT_API_UNTIL = "2026-11-16";

// ── Règles, motifs d'attente, types d'événements ─────────────

/**
 * Règles (garde-fous) qui expliquent une décision de l'autopilote : approbation, refus d'agir, blocage. Stockées dans
 * `AutopilotEvent.rule` et `AutopilotRecState.approvalRule`.
 */
export const AUTOPILOT_RULES = [
  "POLICY_MATCH", // la recommandation correspond à la politique : approuvée seule
  "KILL_SWITCH", // interrupteur général coupé
  "SITE_DISABLED", // interrupteur du site coupé
  "REPO_NOT_LINKED", // pas de dépôt relié au site
  "KIND_NOT_ALLOWED", // type non approuvé automatiquement (EXTERNAL_MANUAL n'est jamais approuvé)
  "SOURCE_NOT_ALLOWED",
  "PRIORITY_NOT_ALLOWED",
  "EFFORT_NOT_ALLOWED",
  "ALREADY_HANDLED", // décision humaine précédente (rejet, retour arrière, mise en attente) : l'autopilote n'y revient pas
  "CAP_APPROVALS_PER_DAY",
  "CAP_OPEN_PRS",
  "CAP_MERGES_PER_DAY",
  "CAP_SITE_BUDGET",
  "CAP_GLOBAL_BUDGET",
  "MERGE_DISABLED", // fusions coupées (global, site ou variable d'environnement)
  "SITE_PAUSED", // fusions suspendues après un retour arrière ou un déploiement malade
  "PROTECTED_PATH", // la PR touche un chemin protégé
  "VERIFIER_REQUIRED", // pas de verdict OK du vérificateur pour le commit actuel
  "VERIFIER_REFUSED",
  "CI_NOT_GREEN",
  "NOT_MERGEABLE", // conflit, brouillon, revue demandée…
  "PUBLICATION_BLOCKED", // problème technique ouvert sur la page visée, ou site d'essai en échec ou à refaire
  "MERGE_IN_FLIGHT", // une autre fusion du même dépôt n'est pas encore en ligne
  "DEPLOY_UNHEALTHY", // le déploiement précédent du dépôt n'est pas sain
  "MERGE_TOKEN_MISSING",
] as const;
export type AutopilotRule = (typeof AUTOPILOT_RULES)[number];

/** Pourquoi une recommandation attend une personne (`AutopilotRecState.attentionReason`) ; chacune déclenche un WhatsApp. */
export const ATTENTION_REASONS = [
  "VERIFIER_REFUSED", // le second agent a refusé : motifs dans verifyReasons
  "VERIFIER_ERROR", // le vérificateur n'a pas pu rendre de verdict après plusieurs essais
  "PROTECTED_PATH", // la PR touche un chemin protégé (pages légales, prix, formulaires, secrets, déploiement…)
  "CI_FAILING", // contrôles en échec que la correction automatique n'a pas résolus
  "MERGE_CONFLICT",
  "MERGE_REFUSED", // GitHub a refusé la fusion (protection de branche, commit modifié…)
  "PUBLICATION_BLOCKED", // bloquée depuis plusieurs jours par un problème technique de la page
  "MERGE_TOKEN_MISSING", // aucun jeton de fusion côté dashboard
  "DEPLOY_FAILED", // le déploiement a échoué (retour arrière lancé)
  "DEPLOY_TIMEOUT", // le déploiement n'est pas terminé dans le délai : rien n'est annulé, une personne regarde
  "POSTCHECK_FAILED", // contrôle après mise en ligne en échec (retour arrière lancé)
  "ROLLED_BACK", // retour arrière effectué
  "ROLLBACK_FAILED", // le retour arrière a échoué : intervention urgente
] as const;
export type AttentionReason = (typeof ATTENTION_REASONS)[number];

export const EVENT_SEVERITIES = ["INFO", "WARNING", "CRITICAL"] as const;
export type EventSeverity = (typeof EVENT_SEVERITIES)[number];

export const EVENT_ACTORS = ["AUTOPILOT", "USER", "SYSTEM"] as const;
export type EventActor = (typeof EVENT_ACTORS)[number];

/** Types d'entrée du journal des actions (`AutopilotEvent.type`). */
export const AUTOPILOT_EVENT_TYPES = [
  "EVENT_DETECTED", // un événement (relevé, audit, Search Console, alerte critique, analyse) a déclenché un passage
  "PASS_TRIGGERED",
  "ANALYSIS_LAUNCHED", // analyse complète hebdomadaire lancée
  "AUTO_APPROVED",
  "APPROVAL_SKIPPED", // refus d'approuver à cause d'un plafond ou d'une règle (une entrée par jour, site et règle)
  "VERIFY_STARTED",
  "VERIFY_OK",
  "VERIFY_REFUSED",
  "VERIFY_ERROR",
  "MERGE_BLOCKED",
  "MERGED",
  "DEPLOY_WATCH_STARTED",
  "DEPLOY_OK",
  "DEPLOY_FAILED",
  "DEPLOY_TIMEOUT",
  "POSTCHECK_OK",
  "POSTCHECK_FAILED",
  "ROLLBACK_STARTED",
  "ROLLBACK_DONE",
  "ROLLBACK_FAILED",
  "ATTENTION_RAISED",
  "ATTENTION_CLEARED",
  "REPORT_GENERATED",
  "REPORT_PUBLISHED",
  "AUTH_MODE_SWITCHED",
  "BUDGET_REACHED",
  "POLICY_CHANGED",
  "SITE_PAUSED",
  "SITE_RESUMED",
] as const;
export type AutopilotEventType = (typeof AUTOPILOT_EVENT_TYPES)[number];

// ── Politique d'autonomie ────────────────────────────────────

/** Valeurs de la politique globale (toutes renseignées). Une surcharge par site peut remplacer une partie d'entre elles. */
export interface AutopilotPolicyValues {
  /** Coupe-circuit : faux = plus rien d'automatique (la surveillance des fusions déjà faites continue). */
  enabled: boolean;
  /** Faux = plus aucune fusion automatique. */
  mergeEnabled: boolean;
  autoApproveKinds: RecommendationKind[];
  autoApproveSources: RecommendationSource[];
  autoApprovePriorities: RecommendationPriority[];
  autoApproveEfforts: RecommendationEffort[];
  maxApprovalsPerDay: number;
  maxOpenPrs: number;
  maxMergesPerDay: number;
  /** Dépense IA du mois par site (dollars). */
  siteMonthlyBudgetUsd: number;
  /** Dépense IA du mois, tous sites, en mode API. */
  monthlyBudgetUsd: number;
  /** Plafond du mois en mode abonnement (valeur au tarif API : garde-fou, rien n'est facturé). */
  subscriptionMonthlyBudgetUsd: number;
  authMode: AuthMode;
  /** AAAA-MM-JJ (UTC). */
  apiUntil: string;
  weeklyAnalysis: boolean;
  weeklyAnalysisIntervalDays: number;
  /** Motifs glob de chemins protégés ajoutés à `DEFAULT_PROTECTED_PATHS`, pour tous les dépôts. */
  protectedPaths: string[];
  deployTimeoutMinutes: number;
  postDeploySettleSeconds: number;
  eventMinIntervalMinutes: number;
}

export interface AutopilotGlobalPolicy extends AutopilotPolicyValues {
  currentAuthMode: ResolvedAuthMode | null;
  authSwitchedAt: Date | null;
  updatedBy: string | null;
  updatedAt: Date | null;
}

/** Surcharge d'un site : `null` = hérite de la politique globale. */
export interface AutopilotSiteOverride {
  siteId: string;
  enabled: boolean | null;
  mergeEnabled: boolean | null;
  autoApproveKinds: RecommendationKind[] | null;
  autoApproveSources: RecommendationSource[] | null;
  autoApprovePriorities: RecommendationPriority[] | null;
  autoApproveEfforts: RecommendationEffort[] | null;
  maxApprovalsPerDay: number | null;
  maxOpenPrs: number | null;
  maxMergesPerDay: number | null;
  /** Dépense IA du mois pour CE site. */
  monthlyBudgetUsd: number | null;
  weeklyAnalysis: boolean | null;
  /** Chemins protégés propres au dépôt (en plus des défauts et de la liste globale). */
  protectedPaths: string[] | null;
  editorialRulesPaths: string[] | null;
  keyPages: string[] | null;
  deployWorkflow: string | null;
  pausedAt: Date | null;
  pauseReason: string | null;
  updatedBy: string | null;
  updatedAt: Date | null;
}

/** Politique applicable à un site, après fusion de la politique globale et de sa surcharge. */
export interface EffectiveAutopilotPolicy {
  siteId: string;
  repoLinked: boolean;
  /** Vrai si l'autopilote peut agir sur ce site : coupe-circuit global levé, site activé ET dépôt relié. */
  active: boolean;
  /** Règle qui rend le site inactif (KILL_SWITCH, SITE_DISABLED, REPO_NOT_LINKED), sinon null. */
  inactiveReason: AutopilotRule | null;
  /** Vrai si les fusions automatiques sont permises : `active`, fusions activées partout, site non suspendu. */
  mergeActive: boolean;
  mergeInactiveReason: AutopilotRule | null;
  paused: boolean;
  pauseReason: string | null;
  autoApproveKinds: RecommendationKind[];
  autoApproveSources: RecommendationSource[];
  autoApprovePriorities: RecommendationPriority[];
  autoApproveEfforts: RecommendationEffort[];
  maxApprovalsPerDay: number;
  maxOpenPrs: number;
  maxMergesPerDay: number;
  /** Plafond du mois de ce site : sa surcharge, sinon `siteMonthlyBudgetUsd` global. */
  siteMonthlyBudgetUsd: number;
  weeklyAnalysis: boolean;
  weeklyAnalysisIntervalDays: number;
  /** Défauts + liste globale + liste du site, sans doublon. */
  protectedPaths: string[];
  /** Fichiers de règles éditoriales cherchés dans le dépôt (ceux du site, sinon `DEFAULT_EDITORIAL_RULES_PATHS`). */
  editorialRulesPaths: string[];
  /** Pages clés contrôlées après la mise en ligne (chemins ou adresses du site) ; toujours au moins « / ». */
  keyPages: string[];
  deployWorkflow: string | null;
  deployTimeoutMinutes: number;
  postDeploySettleSeconds: number;
  eventMinIntervalMinutes: number;
  /** Réglages communs à tous les sites, repris pour l'authentification et le budget. */
  global: Pick<AutopilotPolicyValues, "authMode" | "apiUntil" | "monthlyBudgetUsd" | "subscriptionMonthlyBudgetUsd">;
}

/** Politique livrée : autopilote actif, prudent. À modifier ici ET dans les valeurs par défaut de la table `AutopilotPolicy`. */
export const AUTOPILOT_POLICY_DEFAULTS: Readonly<AutopilotPolicyValues> = {
  enabled: true,
  mergeEnabled: true,
  autoApproveKinds: ["CODE", "WORDPRESS_DRAFT", "EXTERNAL_AUTO"],
  autoApproveSources: ["AUDIT", "ALERT", "IDEA", "AGENT", "SEARCH_CONSOLE", "SUPERVISOR"],
  autoApprovePriorities: ["HIGH", "MEDIUM"],
  autoApproveEfforts: ["SMALL", "MEDIUM"],
  maxApprovalsPerDay: 5,
  maxOpenPrs: 5,
  maxMergesPerDay: 3,
  siteMonthlyBudgetUsd: 30,
  monthlyBudgetUsd: 150,
  subscriptionMonthlyBudgetUsd: 300,
  authMode: "API_THEN_SUBSCRIPTION",
  apiUntil: DEFAULT_API_UNTIL,
  weeklyAnalysis: true,
  weeklyAnalysisIntervalDays: 7,
  protectedPaths: [],
  deployTimeoutMinutes: 30,
  postDeploySettleSeconds: 60,
  eventMinIntervalMinutes: 10,
};

/** EXTERNAL_MANUAL n'est JAMAIS approuvé automatiquement, quelle que soit la politique : une personne seule peut faire ces actions. */
export const NEVER_AUTO_APPROVED_KINDS: readonly RecommendationKind[] = ["EXTERNAL_MANUAL"];

/**
 * Sources de recommandation JAMAIS approuvées automatiquement, même si une politique en base les inclut ; une personne peut toujours
 * les approuver à la main. POSITIONS : les relevés de positions sont hebdomadaires et volatils, et une valeur à null signifie « hors
 * top 100 » OU « échec d'analyse » ; une fausse chute déclenchait un vrai run Claude et une PR. À lever seulement quand les positions
 * seront confirmées par un relevé à la demande. CHAT : une recommandation née d'une discussion avec le superviseur est rédigée par
 * un modèle à partir de texte libre (potentiellement tiers) ; elle n'est jamais approuvée seule, une personne la valide à la main.
 */
export const NEVER_AUTO_APPROVED_SOURCES: readonly RecommendationSource[] = ["POSITIONS", "CHAT"];

/**
 * Alertes fondées sur un relevé de positions. Une recommandation de source ALERT née de l'une d'elles porte le même signal qu'une
 * recommandation POSITIONS (chute, sortie du top 10, concurrent passé devant, cannibalisation possible) : elle n'est donc JAMAIS approuvée automatiquement
 * non plus, même si la politique autorise la source ALERT. Sans cela, la même fausse chute contournait la règle ci-dessus en passant
 * par les alertes. Une personne peut toujours l'approuver à la main.
 */
export const NEVER_AUTO_APPROVED_ALERT_KINDS: readonly string[] = ["position_drop", "position_drop_batch", "leave_top10", "competitor_ahead", "cannibalisation"];

/** Bornes des réglages numériques (validées par les schémas zod et les écrans). */
export const POLICY_LIMITS = {
  maxApprovalsPerDay: { min: 0, max: 50 },
  maxOpenPrs: { min: 1, max: 30 },
  maxMergesPerDay: { min: 0, max: 20 },
  monthlyBudgetUsd: { min: 1, max: 2000 },
  weeklyAnalysisIntervalDays: { min: 1, max: 30 },
  deployTimeoutMinutes: { min: 5, max: 180 },
  postDeploySettleSeconds: { min: 0, max: 900 },
  eventMinIntervalMinutes: { min: 1, max: 1440 },
} as const;

// ── Chemins protégés et règles éditoriales ───────────────────

/** Fichiers de règles éditoriales cherchés dans le dépôt d'un site, dans l'ordre (les existants sont donnés au rédacteur ET au vérificateur). */
export const DEFAULT_EDITORIAL_RULES_PATHS: readonly string[] = [
  "docs/seo/regles-editoriales.md",
  "docs/seo/regles-editoriales/",
  "knowledge.md",
  "docs/knowledge.md",
  "AGENTS.md",
  "CLAUDE.md",
  "src/lib/pricing.ts",
];

/**
 * Motif glob qui protège un fichier ou un dossier de règles éditoriales / de sources (un dossier, terminé par « / », devient « dossier/** »).
 * Les règles ET leurs sources sont protégées : un agent ne peut pas modifier la page qui sert ensuite à « prouver » ses affirmations.
 * Appliqué aux fichiers par défaut ci-dessous ET aux listes personnalisées d'un site (voir `mergePolicy`).
 */
export function protectedPatternForSource(path: string): string {
  const p = path.trim().replace(/^\.?\//, "");
  return p.endsWith("/") ? `${p}**` : p;
}

/**
 * Chemins qu'aucune PR automatique ne peut modifier sans validation humaine (motifs glob : `*` hors `/`, `**` avec `/`, insensible à la casse).
 * Chaque dépôt peut en ajouter (réglage du site). Les rapports `docs/seo/rapports/**` sont toujours permis (voir `ALWAYS_ALLOWED_PATHS`).
 */
export const DEFAULT_PROTECTED_PATHS: readonly string[] = [
  // pages légales
  "**/mentions-legales*", "**/mentions_legales*", "**/legal/**", "**/legales/**", "**/privacy*", "**/confidentialite*",
  "**/politique-de-confidentialite*", "**/cgu*", "**/cgv*", "**/terms*", "**/conditions-generales*", "**/cookies*",
  // prix, tarifs, paiement
  "**/pricing*", "**/tarif*", "**/prix*", "**/paiement*", "**/payment*", "**/checkout*", "**/billing*", "**/webhook*",
  // formulaires, collecte de données et toutes les routes serveur
  "**/forms/**", "**/form/**", "**/formulaire*", "**/contact-form*", "**/api/**",
  // base de données
  "prisma/**", "**/prisma/**", "**/migrations/**", "**/*.sql",
  // secrets
  ".env", ".env.*", "**/.env", "**/.env.*", "**/*.pem", "**/*.key", "**/credentials*", "**/secrets/**", ".npmrc", "**/.npmrc",
  // configuration de déploiement et d'intégration
  ".github/**", "Dockerfile*", "**/Dockerfile*", "docker-compose*", "**/docker-compose*", "deploy/**", "**/nginx*", "vercel.json",
  "netlify.toml", "ecosystem.config.*", ".gitlab-ci.yml", "next.config.*",
  // dépendances, authentification, middleware
  "package.json", "package-lock.json", "pnpm-lock.yaml", "yarn.lock", "**/middleware.*", "**/proxy.ts", "**/auth/**",
  // consignes des agents, règles éditoriales et sources des affirmations : un agent ne modifie pas ce qui sert à le juger
  "**/knowledge.md", "**/AGENTS.md", "**/CLAUDE.md", "docs/seo/regles-editoriales*",
  ...DEFAULT_EDITORIAL_RULES_PATHS.map(protectedPatternForSource),
];

/** Chemins toujours permis, même s'ils correspondent à un motif protégé : les rapports SEO versés dans le dépôt. */
export const ALWAYS_ALLOWED_PATHS: readonly string[] = ["docs/seo/rapports/**"];

/** Dossier des rapports d'analyse versés dans le dépôt d'un site (convention existante, compétence « rapport-seo »). */
export const SITE_REPORTS_DIR = "docs/seo/rapports";
/** Suffixe du fichier de l'état des lieux : `AAAA-MM-JJ-etat-des-lieux.md`. */
export const STATUS_REPORT_FILE_SUFFIX = "etat-des-lieux";

// ── Déclencheurs ─────────────────────────────────────────────

/** Événements qui déclenchent un passage immédiat du superviseur pour un site. */
export const SITE_EVENT_TYPES = ["RANK_WEEK", "AUDIT_DONE", "GSC_SIGNIFICANT", "CRITICAL_ALERT", "AGENT_REPORT"] as const;
export type SiteEventType = (typeof SITE_EVENT_TYPES)[number];

export interface DetectedSiteEvent {
  siteId: string;
  type: SiteEventType;
  /** Référence de l'événement (semaine du relevé, identifiant de l'audit, jour Search Console, identifiant de l'alerte ou du run). */
  ref: string;
  /** Phrase en français pour le journal. */
  message: string;
}

/** Curseurs mémorisés par site (`AutopilotSiteState`) : tout ce qui est antérieur a déjà été pris en compte. */
export interface SiteEventCursors {
  lastRankWeek: string | null;
  lastAuditId: string | null;
  lastGscDate: string | null;
  lastAgentRunId: string | null;
  lastCriticalAlertAt: Date | null;
}

/** Fenêtre de chiffres Search Console (7 jours) comparée à la précédente pour décider si un import est « significatif ». */
export interface GscWindow {
  clicks: number;
  impressions: number;
  /** Position moyenne pondérée, ou null. */
  position: number | null;
}

/** Seuils de « changement significatif » d'un import Search Console. */
export const GSC_SIGNIFICANCE = {
  /** Variation relative des clics (en valeur absolue) à partir de laquelle l'import est significatif. */
  clicksDeltaRatio: 0.2,
  /** Clics minimaux de la période précédente pour que la variation compte (évite le bruit des petits sites). */
  minPreviousClicks: 50,
  impressionsDeltaRatio: 0.3,
  minPreviousImpressions: 500,
  /** Variation de position moyenne (rangs) à partir de laquelle l'import est significatif. */
  positionDelta: 3,
} as const;

// ── Vérificateur ─────────────────────────────────────────────

export const VERIFY_STATES = ["PENDING", "RUNNING", "DONE", "FAILED"] as const;
export type VerifyState = (typeof VERIFY_STATES)[number];

export const VERIFY_VERDICTS = ["OK", "REFUS"] as const;
export type VerifyVerdict = (typeof VERIFY_VERDICTS)[number];

/** Motifs normalisés d'un refus (le texte libre accompagne toujours le code). */
export const VERIFIER_REASON_CODES = [
  "UNSOURCED_CLAIM", // fait non retrouvé dans les sources du site (fonction, prix, chiffre, client, diplôme…)
  "INVENTED_PRICE",
  "LEGAL_CONTENT",
  "SCOPE_CREEP", // la PR dépasse la recommandation
  "BROKEN_MARKUP", // HTML, JSON-LD ou lien cassé
  "SECRET_OR_PRIVATE_DATA",
  "DEPENDENCY_CHANGE",
  "OFF_TOPIC",
  "OTHER",
] as const;
export type VerifierReasonCode = (typeof VERIFIER_REASON_CODES)[number];

export interface VerifierReason {
  code: VerifierReasonCode;
  message: string;
  file?: string;
  line?: number;
}

/** Verdict rendu par le second agent (dernier message du run `PR_REVIEW`, JSON validé par `verifierReportSchema`). */
export interface VerifierReport {
  verdict: VerifyVerdict;
  summary: string;
  reasons: VerifierReason[];
  /** Affirmations nouvelles de la PR et leur source dans le dépôt (vide quand la PR n'affirme rien de nouveau). */
  claims: { text: string; source: string | null }[];
}

/** Essais du vérificateur avant de laisser la PR à une personne (VERIFIER_ERROR). */
export const VERIFIER_MAX_ATTEMPTS = 2;
/** Plafond de dépense d'un run vérificateur (dollars) : plus court et moins cher qu'un run d'écriture. */
export const VERIFIER_MAX_BUDGET_USD = 1;
/** Durée maximale d'un run vérificateur (minutes). */
export const VERIFIER_MAX_MINUTES = 10;

// ── Fusion, déploiement, contrôle en ligne, retour arrière ───

/** Mode de fusion : « squash », pour que le retour arrière soit un seul commit à annuler. */
export const MERGE_METHOD = "squash" as const;

export const DEPLOY_STATES = ["WAITING", "RUNNING", "SUCCEEDED", "FAILED", "TIMEOUT", "NO_WORKFLOW"] as const;
export type DeployState = (typeof DEPLOY_STATES)[number];

export const POST_DEPLOY_STATES = ["PENDING", "PASSED", "FAILED"] as const;
export type PostDeployState = (typeof POST_DEPLOY_STATES)[number];

export const ROLLBACK_STATES = ["PR_OPEN", "MERGED", "DONE", "FAILED"] as const;
export type RollbackState = (typeof ROLLBACK_STATES)[number];

/** Attente de l'apparition d'un workflow GitHub Actions après la fusion, avant de conclure qu'il n'y en a pas (minutes). */
export const DEPLOY_DISCOVERY_MINUTES = 5;
/** Sans workflow observé : délai avant le contrôle en ligne (minutes). */
export const DEPLOY_NO_WORKFLOW_GRACE_MINUTES = 10;
/** Attente maximale de la CI de la PR de retour arrière (minutes). */
export const ROLLBACK_CI_TIMEOUT_MINUTES = 30;
/** Après un retour arrière, les fusions du site sont suspendues jusqu'à reprise par l'utilisateur. */
export const PAUSE_MERGES_AFTER_ROLLBACK = true;

/** Instantané d'une page, pris AVANT la fusion (référence) puis APRÈS la mise en ligne (comparaison). */
export interface PageSnapshot {
  url: string;
  status: number | null;
  title: string | null;
  h1: string | null;
  noindex: boolean;
  canonical: string | null;
  error: string | null;
}

export interface SiteBaselineSnapshot {
  takenAt: string;
  pages: PageSnapshot[];
  sitemap: { status: number | null; urlCount: number | null };
  robots: { status: number | null; disallowAll: boolean };
}

export interface PostDeployFinding {
  check: "PAGE_STATUS" | "PAGE_5XX" | "PAGE_TITLE" | "PAGE_H1" | "PAGE_NOINDEX" | "SITEMAP" | "ROBOTS";
  url: string;
  ok: boolean;
  message: string;
}

export interface PostDeployResult {
  ok: boolean;
  checkedAt: string;
  findings: PostDeployFinding[];
}

// ── Notifications et état des lieux ──────────────────────────

/** Contenu du résumé WhatsApp du lundi (tous sites). */
export interface WeeklySummary {
  weekKey: string;
  from: string;
  to: string;
  detected: number;
  approved: number;
  merged: number;
  live: number;
  rolledBack: number;
  waitingForYou: number;
  manualActions: number;
  /** Évolution sur la semaine, par site (santé de l'audit, visibilité, clics). */
  sites: { siteId: string; name: string; healthScore: number | null; healthDelta: number | null; clicksDeltaPct: number | null; visibilityDelta: number | null }[];
  aiSpendUsd: number;
  dataForSeoSpendUsd: number;
}

/** Chiffres de l'état des lieux hebdomadaire d'un site (stockés en JSON dans `AutopilotStatusReport.data`). */
export interface StatusReportData {
  siteId: string;
  siteName: string;
  domain: string;
  weekKey: string;
  generatedAt: string;
  health: { score: number | null; previous: number | null; errors: number; warnings: number };
  search: { clicks28d: number | null; clicksPrevious28d: number | null; impressions28d: number | null; averagePosition: number | null };
  /** `notMeasured` : dernière semaine sans aucun mot-clé mesuré ; les comptes sont alors vides (jamais des zéros). */
  positions: { tracked: number; top3: number | null; top10: number | null; top100: number | null; visibilityDelta: number | null; notMeasured?: number };
  recommendations: Record<string, number>;
  actionsOfTheWeek: { at: string; type: AutopilotEventType; message: string; prUrl: string | null }[];
  waitingForYou: { id: string; title: string; reason: AttentionReason | null; prUrl: string | null }[];
  manualActions: { id: string; title: string }[];
  spend: { aiUsd: number; dataForSeoUsd: number };
}

// ── Cycle ────────────────────────────────────────────────────

/** Étapes du cycle de l'autopilote, dans l'ordre d'exécution (voir `cycle.ts`). */
export const CYCLE_STEPS = [
  "events", // détecte les événements et lance les passages du superviseur
  "approval", // approuve et applique les recommandations qui correspondent à la politique
  "verification-start", // lance le second agent sur les PR prêtes
  "verification-collect", // recueille les verdicts
  "merge", // fusionne les PR vérifiées
  "deploy", // suit le déploiement des fusions
  "post-deploy", // contrôle le site en ligne
  "rollback", // annule ce qui a mal tourné
  "reports", // état des lieux hebdomadaire
] as const;
export type CycleStep = (typeof CYCLE_STEPS)[number];

/** Étapes qui continuent même quand l'interrupteur général est coupé : elles surveillent et réparent ce qui est déjà fusionné. */
export const STEPS_ACTIVE_WHEN_DISABLED: readonly CycleStep[] = ["deploy", "post-deploy", "rollback"];

export interface StepResult {
  step: CycleStep;
  /** Éléments traités (recommandations, sites…). */
  processed: number;
  /** Phrases pour le journal du worker. */
  notes: string[];
  errors: string[];
  /** Étape non exécutée (raison). */
  skipped?: string;
}

/** Ce que reçoit chaque étape du cycle. `now` est injectable pour les tests. */
export interface StepContext {
  now: Date;
}

/** Ce que rend chaque étape (le cycle y ajoute `step`). Une étape ne lève jamais : ses échecs vont dans `errors`. */
export type StepOutcome = Omit<StepResult, "step">;

export interface CycleResult {
  startedAt: Date;
  finishedAt: Date;
  steps: StepResult[];
}

/** Période du cycle de l'autopilote dans le worker (millisecondes). */
export const AUTOPILOT_CYCLE_INTERVAL_MS = 120_000;

// ── Journal et état par recommandation ───────────────────────

export interface AutopilotEventInput {
  type: AutopilotEventType;
  siteId?: string | null;
  recommendationId?: string | null;
  actor?: EventActor;
  rule?: AutopilotRule | null;
  severity?: EventSeverity;
  message: string;
  detail?: unknown;
  costUsd?: number | null;
  prUrl?: string | null;
}

export interface AutopilotEvent {
  id: string;
  createdAt: Date;
  siteId: string | null;
  recommendationId: string | null;
  type: AutopilotEventType;
  actor: EventActor;
  rule: AutopilotRule | null;
  severity: EventSeverity;
  message: string;
  detail: string | null;
  costUsd: number | null;
  prUrl: string | null;
}

export const EVENT_MESSAGE_MAX_CHARS = 500;
export const EVENT_DETAIL_MAX_CHARS = 4_000;

export interface AutopilotRecommendationState {
  recommendationId: string;
  approvedBy: "USER" | "AUTOPILOT" | null;
  approvalRule: AutopilotRule | null;
  verifyState: VerifyState | null;
  verifyVerdict: VerifyVerdict | null;
  verifyReasons: VerifierReason[] | null;
  verifyRunId: string | null;
  verifyAttempts: number;
  verifyCostUsd: number | null;
  verifiedHeadSha: string | null;
  verifiedAt: Date | null;
  baselineSnapshot: SiteBaselineSnapshot | null;
  mergedBy: "USER" | "AUTOPILOT" | null;
  mergedAt: Date | null;
  mergeCommitSha: string | null;
  deployState: DeployState | null;
  deployStartedAt: Date | null;
  deployFinishedAt: Date | null;
  deployRunUrl: string | null;
  postDeployState: PostDeployState | null;
  postDeployResult: PostDeployResult | null;
  postDeployAt: Date | null;
  rollbackState: RollbackState | null;
  rollbackPrNumber: number | null;
  rollbackPrUrl: string | null;
  rollbackAt: Date | null;
  attentionReason: AttentionReason | null;
  attentionAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

// ── Décisions (entrées et sorties des fonctions pures de l'autopilote) ──

export interface ApprovalCounters {
  /** Recommandations du site approuvées par l'autopilote depuis minuit UTC. */
  approvedToday: number;
  /** Pull requests ouvertes du site (statuts PR_OPEN à READY_TO_MERGE, et VERIFYING). */
  openPrs: number;
  /** Dépense IA du site ce mois-ci (dollars). */
  siteSpendUsd: number;
  /** Dépense IA de tous les sites ce mois-ci, dans le mode courant (dollars). */
  globalSpendUsd: number;
}

export interface ApprovalInput {
  rec: Pick<Recommendation, "id" | "siteId" | "kind" | "source" | "priority" | "effort" | "status">;
  policy: EffectiveAutopilotPolicy;
  counters: ApprovalCounters;
  /** État automatique de la recommandation (attention, retour arrière…), s'il existe. */
  state: Pick<AutopilotRecommendationState, "attentionReason" | "rollbackState"> | null;
  /** Une décision humaine a déjà été prise sur cette recommandation (rejet puis réouverture à la main). */
  reopenedByUser: boolean;
  /** Type de l'alerte d'origine quand la recommandation vient d'une alerte (source ALERT) ; absent ou null sinon. */
  alertKind?: string | null;
}

export type ApprovalDecision = { approve: true; rule: "POLICY_MATCH" } | { approve: false; rule: AutopilotRule; message: string };

/** Ce que GitHub dit d'une pull request au moment de décider de la fusionner (lu par l'API, jamais déduit de la base). */
export interface PullRequestLive {
  number: number;
  state: "OPEN" | "CLOSED" | "MERGED";
  draft: boolean;
  headSha: string;
  baseRef: string;
  /** Fusionnable sans conflit ; null tant que GitHub calcule. */
  mergeable: boolean | null;
  /** Synthèse des contrôles du commit de tête : SUCCESS, PENDING, FAILURE, NONE (aucun contrôle). */
  checks: "SUCCESS" | "PENDING" | "FAILURE" | "NONE";
  changesRequested: boolean;
  /** Branche de tête de la PR (doit commencer par « claude/ » pour une fusion automatique). */
  headRef: string;
  /** `proprietaire/depot` de la branche de tête (différent du dépôt de base pour un fork). */
  headRepoFullName: string;
  /**
   * Fichiers de la PR. Le port GitHub DOIT fournir, pour chaque renommage, l'ancien ET le nouveau chemin (`previous_filename` de GitHub),
   * et inclure les fichiers supprimés : un renommage hors d'un chemin protégé ou une suppression ne doivent pas échapper au contrôle.
   */
  files: (string | { path: string; previousPath?: string | null })[];
  /**
   * Chemins de la PR (nouveaux chemins et anciens chemins des renommages) dont le mode git est 120000 (lien symbolique) ou 160000 (sous-module),
   * lus dans l'arbre du commit de tête. Le port GitHub DOIT le fournir (liste vide s'il n'y en a pas) ; non vide = refus sans IA (PROTECTED_PATH).
   * Si l'arbre est illisible ou tronqué, le port met `filesTruncated` à vrai.
   */
  specialFiles: string[];
  /** Chemins SUPPRIMÉS par la PR (statut « removed » de GitHub), absent s'il n'y en a pas. Une PR qui supprime un fichier n'est pas une simple addition. */
  removedFiles?: string[];
  /** Le port GitHub DOIT le mettre à vrai quand la liste est tronquée (GitHub plafonne la liste des fichiers à 3 000) : une liste incomplète bloque la fusion. */
  filesTruncated?: boolean;
  /** Nombre total de fichiers annoncé par GitHub (`changed_files`) : s'il dépasse `files.length`, la liste est incomplète. */
  changedFiles?: number;
  /** Additions + suppressions annoncées par GitHub pour ce SHA de tête. */
  changedLines?: number;
}

export interface MergeCheckInput {
  rec: Pick<Recommendation, "id" | "siteId" | "kind" | "status" | "prState" | "ciState" | "hasConflicts" | "reviewState">;
  /**
   * Le verdict n'est utilisable que si `verifyState` vaut DONE, `verifyVerdict` OK et `verifiedHeadSha` (commit pour lequel le verdict a été
   * rendu) est égal au commit de tête lu sur GitHub : voir `isVerdictUsable` (garde-etat.ts).
   */
  state: Pick<AutopilotRecommendationState, "attentionReason" | "verifyState" | "verifyVerdict" | "verifiedHeadSha"> | null;
  policy: EffectiveAutopilotPolicy;
  live: PullRequestLive;
  /** Fusions automatiques du site depuis minuit UTC. */
  mergesToday: number;
  /** Une autre recommandation du même dépôt est fusionnée mais pas encore en ligne et contrôlée. */
  mergeInFlight: boolean;
  /** Le déploiement précédent du dépôt est sain (dernier workflow de la branche par défaut sans échec, aucun retour arrière en suspens). */
  previousDeploymentHealthy: boolean;
  mergeTokenPresent: boolean;
  /** Chemins de la PR qui correspondent à un motif protégé (calculés par `findProtectedPathViolations`). */
  protectedViolations: string[];
}

export type MergeDecision = { merge: true; headSha: string } | { merge: false; rule: AutopilotRule; message: string; attention: AttentionReason | null };

// ── Libellés français (vouvoiement dans les textes visibles) ─

export const AUTH_MODE_LABELS: Record<AuthMode, string> = {
  API: "Clé API Anthropic",
  SUBSCRIPTION: "Abonnement Claude",
  API_THEN_SUBSCRIPTION: "Clé API, puis abonnement à la date choisie",
};

export const RESOLVED_AUTH_MODE_LABELS: Record<ResolvedAuthMode, string> = { API: "Clé API", SUBSCRIPTION: "Abonnement" };

export const AUTH_DECISION_REASON_LABELS: Record<AuthDecisionReason, string> = {
  FIXED_API: "Mode API choisi dans les réglages",
  FIXED_SUBSCRIPTION: "Mode abonnement choisi dans les réglages",
  API_BEFORE_DATE: "Clé API utilisée jusqu'à la date de bascule",
  DATE_REACHED: "Date de bascule atteinte : abonnement utilisé",
  API_BUDGET_EXHAUSTED: "Plafond du mois atteint en mode API : abonnement utilisé",
};

export const AUTOPILOT_RULE_LABELS: Record<AutopilotRule, string> = {
  POLICY_MATCH: "Correspond à votre politique d'autonomie",
  KILL_SWITCH: "La politique de l'autopilote est désactivée : plus d'approbation, de vérification, de fusion ni de rapport (la surveillance et le retour arrière des fusions déjà faites continuent)",
  SITE_DISABLED: "L'autopilote est coupé pour ce site",
  REPO_NOT_LINKED: "Aucun dépôt n'est relié à ce site",
  KIND_NOT_ALLOWED: "Ce type d'action n'est pas approuvé automatiquement",
  SOURCE_NOT_ALLOWED: "Cette source n'est pas approuvée automatiquement",
  PRIORITY_NOT_ALLOWED: "Cette priorité n'est pas approuvée automatiquement",
  EFFORT_NOT_ALLOWED: "Cet effort n'est pas approuvé automatiquement",
  ALREADY_HANDLED: "Une personne s'en est déjà occupée : l'autopilote n'y revient pas",
  CAP_APPROVALS_PER_DAY: "Plafond d'approbations du jour atteint pour ce site",
  CAP_OPEN_PRS: "Plafond de propositions de modification (PR) ouvertes atteint pour ce site",
  CAP_MERGES_PER_DAY: "Plafond de fusions du jour atteint pour ce site",
  CAP_SITE_BUDGET: "Budget IA du mois atteint pour ce site",
  CAP_GLOBAL_BUDGET: "Budget IA du mois atteint pour l'ensemble des sites",
  MERGE_DISABLED: "Les fusions automatiques sont coupées",
  SITE_PAUSED: "Les fusions de ce site sont suspendues",
  PROTECTED_PATH: "La modification touche un fichier protégé",
  VERIFIER_REQUIRED: "Le second agent n'a pas encore validé la dernière version",
  VERIFIER_REFUSED: "Le second agent a refusé la modification",
  CI_NOT_GREEN: "Les contrôles automatiques ne sont pas tous réussis",
  NOT_MERGEABLE: "La proposition de modification (PR) ne peut pas être fusionnée en l'état",
  PUBLICATION_BLOCKED: "Un problème technique de la page bloque la fusion",
  MERGE_IN_FLIGHT: "Une autre fusion de ce dépôt n'est pas encore en ligne",
  DEPLOY_UNHEALTHY: "Le dernier déploiement de ce dépôt n'est pas sain",
  MERGE_TOKEN_MISSING: "Aucun jeton de fusion n'est configuré",
};

export const ATTENTION_REASON_LABELS: Record<AttentionReason, string> = {
  VERIFIER_REFUSED: "Le second agent a refusé la modification : à valider par vous",
  VERIFIER_ERROR: "Le second agent n'a pas pu vérifier la modification : à valider par vous",
  PROTECTED_PATH: "La modification touche un fichier protégé : à valider par vous",
  CI_FAILING: "Les contrôles automatiques échouent toujours : à regarder",
  MERGE_CONFLICT: "Conflit avec la version en ligne : à résoudre",
  MERGE_REFUSED: "GitHub a refusé la fusion : à regarder",
  PUBLICATION_BLOCKED: "Fusion bloquée depuis 3 jours par un problème de la page ou du site d'essai : à regarder",
  MERGE_TOKEN_MISSING: "Aucun jeton de fusion n'est configuré : à renseigner",
  DEPLOY_FAILED: "Le déploiement a échoué : retour arrière lancé",
  DEPLOY_TIMEOUT: "Le déploiement n'est pas terminé dans le délai : à regarder",
  POSTCHECK_FAILED: "Le contrôle du site en ligne a échoué : retour arrière lancé",
  ROLLED_BACK: "Modification annulée après sa mise en ligne",
  ROLLBACK_FAILED: "Le retour arrière a échoué : intervention urgente",
};

export const AUTOPILOT_EVENT_TYPE_LABELS: Record<AutopilotEventType, string> = {
  EVENT_DETECTED: "Événement détecté",
  PASS_TRIGGERED: "Passage du superviseur déclenché",
  ANALYSIS_LAUNCHED: "Analyse hebdomadaire lancée",
  AUTO_APPROVED: "Recommandation approuvée automatiquement",
  APPROVAL_SKIPPED: "Approbation différée",
  VERIFY_STARTED: "Vérification lancée",
  VERIFY_OK: "Vérification réussie",
  VERIFY_REFUSED: "Vérification refusée",
  VERIFY_ERROR: "Vérification impossible",
  MERGE_BLOCKED: "Fusion bloquée",
  MERGED: "Proposition de modification (PR) fusionnée",
  DEPLOY_WATCH_STARTED: "Suivi du déploiement commencé",
  DEPLOY_OK: "Déploiement réussi",
  DEPLOY_FAILED: "Déploiement échoué",
  DEPLOY_TIMEOUT: "Déploiement trop long",
  POSTCHECK_OK: "Site en ligne contrôlé",
  POSTCHECK_FAILED: "Contrôle du site en ligne échoué",
  ROLLBACK_STARTED: "Retour arrière lancé",
  ROLLBACK_DONE: "Retour arrière terminé",
  ROLLBACK_FAILED: "Retour arrière échoué",
  ATTENTION_RAISED: "Validation demandée",
  ATTENTION_CLEARED: "Validation donnée",
  REPORT_GENERATED: "État des lieux produit",
  REPORT_PUBLISHED: "État des lieux versé dans le dépôt",
  AUTH_MODE_SWITCHED: "Mode d'authentification changé",
  BUDGET_REACHED: "Budget atteint",
  POLICY_CHANGED: "Politique modifiée",
  SITE_PAUSED: "Fusions du site suspendues",
  SITE_RESUMED: "Fusions du site reprises",
};

export const EVENT_SEVERITY_LABELS: Record<EventSeverity, string> = { INFO: "Information", WARNING: "À surveiller", CRITICAL: "Critique" };

export const VERIFY_VERDICT_LABELS: Record<VerifyVerdict, string> = { OK: "Validée", REFUS: "Refusée" };

export const DEPLOY_STATE_LABELS: Record<DeployState, string> = {
  WAITING: "En attente du déploiement",
  RUNNING: "Déploiement en cours",
  SUCCEEDED: "Déploiement réussi",
  FAILED: "Déploiement échoué",
  TIMEOUT: "Déploiement trop long",
  NO_WORKFLOW: "Aucun déploiement observé",
};

export const POST_DEPLOY_STATE_LABELS: Record<PostDeployState, string> = {
  PENDING: "Contrôle du site en cours",
  PASSED: "Site contrôlé : tout est en ordre",
  FAILED: "Contrôle du site échoué",
};

export const ROLLBACK_STATE_LABELS: Record<RollbackState, string> = {
  PR_OPEN: "Retour arrière en préparation",
  MERGED: "Retour arrière fusionné, déploiement en cours",
  DONE: "Retour arrière terminé",
  FAILED: "Retour arrière échoué",
};

export const CYCLE_STEP_LABELS: Record<CycleStep, string> = {
  events: "Détection des événements",
  approval: "Approbation automatique",
  "verification-start": "Lancement des vérifications",
  "verification-collect": "Verdicts des vérifications",
  merge: "Fusion automatique",
  deploy: "Suivi des déploiements",
  "post-deploy": "Contrôle du site en ligne",
  rollback: "Retours arrière",
  reports: "États des lieux",
};

export const SITE_EVENT_TYPE_LABELS: Record<SiteEventType, string> = {
  RANK_WEEK: "Nouveau relevé hebdomadaire des positions",
  AUDIT_DONE: "Audit technique terminé",
  GSC_SIGNIFICANT: "Changement notable dans Search Console",
  CRITICAL_ALERT: "Alerte critique",
  AGENT_REPORT: "Analyse complète de l'Agent SEO terminée",
};
