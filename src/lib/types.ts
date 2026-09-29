/**
 * Types échangés entre l'API et l'interface (JSON). Aucun import Prisma ici : ce fichier est
 * utilisable côté navigateur. Les dates voyagent en chaînes ISO.
 */
import type { Priority, ProviderKind, Workflow } from "@/lib/email/types";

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

export interface EmailDetail extends EmailListItem {
  bodyText: string | null;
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
