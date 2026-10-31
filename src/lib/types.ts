/**
 * Types échangés entre l'API et l'interface (JSON). Aucun import Prisma ici : ce fichier est
 * utilisable côté navigateur. Les dates voyagent en chaînes ISO.
 */
import type { Priority, ProviderKind, Workflow } from "@/lib/email/types";
import type { SeoReport } from "@/lib/seo";

export type AccountStatusDto = "ACTIVE" | "ERROR" | "NEEDS_REAUTH" | "PAUSED";
export type EmailStatusFilter = "all" | "unread" | "read" | "needs_action" | "waiting";
/** « recent » : du plus récent au plus ancien — « urgency » : score d'urgence décroissant, puis récence. */
export type EmailSort = "recent" | "urgency";

export interface AccountDto {
  id: string;
  label: string;
  email: string;
  provider: ProviderKind;
  color: string;
  enabled: boolean;
  status: AccountStatusDto;
  lastError: string | null;
  lastSyncAt: string | null;
  unreadCount: number;
  /** IMAP uniquement : paramètres non secrets (pour afficher l'hôte et préremplir « Reconnecter »). */
  imap?: { host: string; port: number; secure: boolean };
  username?: string;
  /** Compte fictif du jeu de données de démo. */
  demo?: boolean;
  /** Identité d'envoi. */
  senderName: string | null;
  signature: string | null;
  /** Peut-on répondre depuis ce compte ? (IMAP : seulement si un serveur SMTP est configuré) */
  canSend: boolean;
  smtp?: { host: string; port: number; secure: boolean; username?: string; saveToSent: boolean };
}

export interface EmailListItem {
  id: string;
  accountId: string;
  accountLabel: string;
  accountColor: string;
  provider: ProviderKind;
  fromName: string | null;
  fromAddress: string;
  subject: string;
  summary: string;
  receivedAt: string;
  isRead: boolean;
  isStarred: boolean;
  hasAttachments: boolean;
  priority: Priority;
  workflow: Workflow;
}

export interface AttachmentDto {
  /** Rang dans la liste (sert à l'URL de téléchargement). */
  index: number;
  filename: string;
  mimeType: string;
  size: number;
}

export interface EmailDetail extends EmailListItem {
  bodyText: string | null;
  /** HTML déjà nettoyé côté serveur (à afficher dans une iframe isolée). */
  bodyHtml: string | null;
  attachments: AttachmentDto[];
  cc: string[];
  /** Contexte de réponse : identité d'envoi du compte et possibilité d'envoyer. */
  reply: { canReply: boolean; blockedReason: string | null; signature: string | null; senderName: string | null; accountEmail: string };
  to: string[];
  urgencyScore: number;
  urgencyReasons: string[];
  labels: string[];
  /** Lien direct vers le message dans l'interface web du fournisseur (Gmail seulement). */
  webUrl: string | null;
}

export interface EmailPage {
  items: EmailListItem[];
  nextCursor: string | null;
}

export interface StatsDto {
  totalUnread: number;
  urgentUnread: number;
  needsAction: number;
  accounts: AccountDto[];
}

export interface EmailPatch {
  isRead?: boolean;
  workflow?: Workflow;
  archived?: boolean;
}

// ── Kanban ──

export type CardStatus = "TODO" | "DOING" | "BLOCKED" | "DONE";

export interface CardDto {
  id: string;
  projectId: string;
  title: string;
  description: string | null;
  status: CardStatus;
  priority: Priority;
  blocker: string | null;
  dueDate: string | null;
  position: number;
  /** Email à l'origine de la tâche, s'il y en a un. */
  email: { id: string; subject: string } | null;
  createdAt: string;
}

export type CiStatus = "SUCCESS" | "FAILURE" | "PENDING" | "NONE";

/** Un dépôt GitHub relié à un projet, avec l'état rapporté par OpenClaw (null = jamais reçu). */
export interface RepoDto {
  id: string;
  /** « proprietaire/depot » */
  fullName: string;
  url: string;
  defaultBranch: string | null;
  lastCommit: { sha: string; message: string; author: string | null; at: string } | null;
  /** Commits des 7 derniers jours. */
  commits7d: number | null;
  openPrs: number | null;
  ci: { status: CiStatus; url: string | null } | null;
  /** Dernier rapport reçu d'OpenClaw. */
  syncedAt: string | null;
}

export interface ProjectSummaryDto {
  id: string;
  name: string;
  description: string | null;
  status: "ACTIVE" | "PAUSED" | "DONE";
  color: string;
  /** 0-100 : part des cartes terminées. */
  progress: number;
  counts: Record<CardStatus, number>;
  /** Cartes non terminées dont l'échéance est dépassée. */
  overdue: number;
  blockers: { id: string; title: string; blocker: string | null }[];
  repos: RepoDto[];
  /** Commit le plus récent parmi les dépôts du projet (null si aucun rapport reçu). */
  lastCommitAt: string | null;
  updatedAt: string;
}

export interface ProjectDetailDto extends ProjectSummaryDto {
  cards: CardDto[];
}

// ── Claude sur les dépôts (runs) ──

export type RunStatusDto = "QUEUED" | "RUNNING" | "SUCCESS" | "FAILED" | "STOPPED";

export type RunKindDto = "ISSUE" | "SEO_AUDIT" | "SUPERVISEUR" | "PR_FIX" | "PR_REVIEW";

export interface RunDto {
  id: string;
  /** ISSUE : travail sur un dépôt (issue → PR) ; SEO_AUDIT : analyse SEO d'un site (rapport, rien n'est modifié). */
  kind: RunKindDto;
  /** Toujours renseignés pour ISSUE, null pour SEO_AUDIT. */
  projectId: string | null;
  projectName: string | null;
  /** « proprietaire/depot » */
  repo: string | null;
  /** SEO_AUDIT : site (identifiant Umami) et son domaine. */
  siteId: string | null;
  siteDomain: string | null;
  title: string;
  body: string | null;
  issueNumber: number | null;
  issueUrl: string | null;
  status: RunStatusDto;
  stopRequested: boolean;
  branch: string | null;
  prUrl: string | null;
  summary: string | null;
  error: string | null;
  costUsd: number | null;
  turns: number | null;
  model: string | null;
  eventCount: number;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
}

export interface RunEventDto {
  seq: number;
  kind: "init" | "prompt" | "text" | "tool_use" | "tool_result" | "result" | "log" | "status";
  tool: string | null;
  toolUseId: string | null;
  title: string;
  detail: string | null;
  isError: boolean;
  at: string;
}

/** Un run et les événements qui suivent `after` (le navigateur ne relit jamais l'historique). */
export interface RunDetailDto {
  run: RunDto;
  events: RunEventDto[];
  /** SEO_AUDIT terminé : le rapport de Claude (null tant qu'il n'est pas rendu). */
  report: SeoReport | null;
}

/** Dépôt GitHub qui contient le code d'un site (module SEO, écran Paramètres du site → Agent SEO). */
export interface SiteRepoDto {
  /** Dépôt relié à ce site, s'il y en a un. */
  linked: { id: string; fullName: string; projectId: string; projectName: string } | null;
  /** Tous les dépôts des projets (pour choisir). */
  options: { id: string; fullName: string; projectName: string; siteId: string | null }[];
}

/** Pilote automatique SEO d'un site : réglages et état. */
export interface AutopilotDto {
  enabled: boolean;
  intervalDays: number;
  maxPerAnalysis: number;
  maxOpenPrs: number;
  monthlyBudgetUsd: number;
  lastRunAt: string | null;
  nextRunAt: string | null;
  /** L’analyse est due : elle démarre au prochain passage du worker (moins d’un quart d’heure). */
  due: boolean;
  /** Dernière décision du pilote, en une phrase. */
  lastNote: string | null;
  spentThisMonthUsd: number;
  /** Dépôt qui reçoit les pull requests (null : le site n'en a pas, le pilote ne peut pas être activé). */
  repo: string | null;
}

// ── Sessions Claude (PC et cloud) ──

export type SessionSourceDto = "LOCAL" | "CLOUD";

export interface SessionDto {
  id: string;
  source: SessionSourceDto;
  projectId: string | null;
  projectName: string | null;
  /** « proprietaire/depot » quand on le connaît */
  repo: string | null;
  title: string;
  branch: string | null;
  lastActivityAt: string | null;
  // ── LOCAL ──
  /** Déduit des rapports de l'agent du PC (voir claude-session-state.ts). */
  localState: "WORKING" | "IDLE" | "ENDED" | "OFFLINE" | null;
  cwd: string | null;
  host: string | null;
  entrypoint: string | null;
  model: string | null;
  eventCount: number;
  lastText: string | null;
  startedAt: string | null;
  lastSeenAt: string | null;
  // ── CLOUD ──
  cloudState: "RECENT" | "OPEN_PR" | "MERGED" | "CLOSED" | "BRANCH" | null;
  prNumber: number | null;
  prUrl: string | null;
  sessionUrl: string | null;
}

export interface SessionsListDto {
  local: SessionDto[];
  cloud: SessionDto[];
  /** Dernier rapport reçu de l'agent du PC, tous projets confondus (null = jamais). */
  agentLastSeenAt: string | null;
}

/** Une session et les événements qui suivent `after` (même principe que les runs). */
export interface SessionDetailDto {
  session: SessionDto;
  events: RunEventDto[];
}
