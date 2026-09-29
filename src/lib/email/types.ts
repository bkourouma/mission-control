/**
 * Contrat commun à tous les fournisseurs de courrier. Un connecteur (Gmail, IMAP…) sait :
 *  - `sync`   : lire ce qui a changé depuis le dernier curseur et le renvoyer sous forme NORMALISÉE ;
 *  - `setRead` / `archive` : répercuter une action de l'utilisateur côté serveur distant.
 * Les connecteurs ne touchent JAMAIS la base : `sync.ts` est le seul endroit qui persiste.
 */

export type Priority = "LOW" | "NORMAL" | "HIGH" | "URGENT";
export type Workflow = "NONE" | "NEEDS_ACTION" | "WAITING";
export type ProviderKind = "GMAIL" | "IMAP";

// ── Paramètres de compte ─────────────────────────────────────

export interface ServerSettings {
  host: string;
  port: number;
  /** true = TLS direct (993 / 465). false = STARTTLS si le serveur le propose. */
  secure: boolean;
}

/** Partie NON secrète, stockée en clair dans `Account.settings`. */
export interface AccountSettings {
  /** Compte fictif créé par `npm run db:seed` : aucune connexion réelle, les actions restent locales. */
  demo?: boolean;
  /** Identifiant de connexion (souvent l'adresse email complète). */
  username?: string;
  imap?: ServerSettings;
  /** `saveToSent` : ranger une copie dans « Envoyés » (inutile chez Gmail/Outlook, qui le font seuls). */
  smtp?: ServerSettings & { username?: string; saveToSent?: boolean };
}

/** Partie secrète, chiffrée dans `Account.credentialsEnc`. */
export type AccountSecrets =
  | { kind: "IMAP"; password: string; smtpPassword?: string }
  | { kind: "GMAIL"; refreshToken: string };

// ── Message normalisé ────────────────────────────────────────

/** Pièce jointe (métadonnées seulement : le contenu est récupéré à la demande, jamais stocké). */
export interface AttachmentMeta {
  /** Gmail : attachmentId — IMAP : numéro de partie MIME (« 2.1 »). */
  id: string;
  filename: string;
  mimeType: string;
  size: number;
}

export interface NormalizedMessage {
  remoteId: string;
  folder: string;
  threadId?: string;
  messageId?: string;
  fromName?: string;
  fromAddress: string;
  to: string[];
  subject: string;
  snippet: string;
  bodyText: string;
  /** HTML déjà nettoyé (voir html.ts), s'il existe. */
  bodyHtml?: string | null;
  hasAttachments: boolean;
  attachments: AttachmentMeta[];
  labels: string[];
  receivedAt: Date;
  isRead: boolean;
  isStarred: boolean;
  /** Envoi de masse / automatique (List-Unsubscribe, Precedence: bulk…). */
  isBulk: boolean;
}

// ── Synchronisation ──────────────────────────────────────────

/** Message déjà en base : sert à détecter ce qui a changé ou disparu côté serveur. */
export interface KnownMessage {
  remoteId: string;
  isRead: boolean;
  isStarred: boolean;
}

export interface SyncContext {
  /** Curseur mémorisé lors de la dernière synchro (null = première synchro). */
  cursor: string | null;
  /** Messages récents déjà connus et non archivés. */
  known: KnownMessage[];
  initialDays: number;
  initialMax: number;
}

export interface FlagUpdate {
  remoteId: string;
  isRead: boolean;
  isStarred: boolean;
  labels?: string[];
}

export interface SyncOutcome {
  /** Nouveaux messages (ou messages dont le contenu est à rafraîchir). */
  upserts: NormalizedMessage[];
  /** Changements de statut sur des messages déjà connus. */
  flagUpdates: FlagUpdate[];
  /** Messages qui ne sont plus dans la boîte de réception côté serveur (archivés / supprimés / déplacés). */
  removedRemoteIds: string[];
  /** Nouveau curseur à mémoriser. */
  cursor: string;
  /** Nombre de non-lus renvoyé par le serveur (autoritatif). */
  unreadCount: number;
}

export interface MailProvider {
  sync(ctx: SyncContext): Promise<SyncOutcome>;
  setRead(remoteId: string, read: boolean): Promise<void>;
  archive(remoteId: string): Promise<void>;
  /** Télécharge une pièce jointe à la demande (plafonnée à MAX_ATTACHMENT_BYTES). */
  downloadAttachment(remoteId: string, attachment: AttachmentMeta): Promise<Buffer>;
}

/** Au-delà, on refuse de télécharger (mémoire du serveur). */
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

/**
 * Erreur d'authentification définitive (mot de passe changé, accès révoqué…).
 * Le worker cesse de réessayer et l'interface demande à l'utilisateur de reconnecter le compte.
 */
export class MailAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MailAuthError";
  }
}
