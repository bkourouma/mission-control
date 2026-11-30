import type { Account, Prisma } from "@/generated/prisma/client";
import { decryptJson, encryptJson } from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { GmailProvider } from "@/lib/email/gmail";
import { ImapProvider, testImapConnection, type ImapConnection } from "@/lib/email/imap";
import { verifySmtp } from "@/lib/email/smtp";
import { AccountConfigError, DEMO_SMTP_MESSAGE, withReadableCredentials } from "@/lib/email/credentials";
import { describeMailError } from "@/lib/email/errors";
import { HttpError, notFound } from "@/lib/http";
import type { AccountSecrets, AccountSettings, MailProvider, ServerSettings } from "@/lib/email/types";
import type { AccountDto } from "@/lib/types";
import type { AccountPatch, ImapAccountInput } from "@/lib/schemas";

/** Couleurs attribuées tour à tour aux comptes (repérage visuel dans la boîte globale). */
export const ACCOUNT_COLORS = ["#6366f1", "#22c55e", "#f59e0b", "#ec4899", "#06b6d4", "#a855f7", "#ef4444", "#84cc16"];

async function nextColor(): Promise<string> {
  const count = await prisma.account.count();
  return ACCOUNT_COLORS[count % ACCOUNT_COLORS.length];
}

export const readSettings = (account: Pick<Account, "settings">) => account.settings as unknown as AccountSettings;
export const readSecrets = (account: Pick<Account, "credentialsEnc">) => decryptJson<AccountSecrets>(account.credentialsEnc);

/** Paramètres de connexion IMAP d'un compte (déchiffre le mot de passe). */
export function imapConnectionFor(account: Account): ImapConnection {
  const settings = readSettings(account);
  const secrets = readSecrets(account);
  if (account.provider !== "IMAP" || secrets.kind !== "IMAP" || !settings.imap) {
    throw new AccountConfigError("imap");
  }
  return { server: settings.imap, username: settings.username ?? account.email, password: secrets.password };
}

/** Connecteur inerte des comptes de démonstration : ne contacte aucun serveur, ne change rien. */
class DemoProvider implements MailProvider {
  constructor(private readonly account: Pick<Account, "syncCursor" | "unreadCount">) {}
  async sync() {
    return {
      upserts: [],
      flagUpdates: [],
      removedRemoteIds: [],
      cursor: this.account.syncCursor ?? "demo",
      unreadCount: this.account.unreadCount,
    };
  }
  async setRead() {}
  async archive() {}
  async downloadAttachment(_remoteId: string, attachment: { filename: string }): Promise<Buffer> {
    return Buffer.from(`Pièce jointe de démonstration : ${attachment.filename}\n\nCe compte est fictif, ce fichier est généré à la volée.\n`, "utf8");
  }
}

/** Construit le bon connecteur (Gmail ou IMAP) pour un compte. */
export function createProviderFor(account: Account): MailProvider {
  if (readSettings(account).demo) return new DemoProvider(account);
  if (account.provider === "GMAIL") {
    const secrets = readSecrets(account);
    if (secrets.kind !== "GMAIL") throw new AccountConfigError("gmail");
    return new GmailProvider(secrets.refreshToken);
  }
  return new ImapProvider(imapConnectionFor(account));
}

/** Réglages d'envoi (SMTP) d'un compte IMAP : hôte + identifiants déchiffrés, ou null s'il n'y en a pas. */
export function smtpConfigFor(account: Account): { server: ServerSettings; username: string; password: string; saveToSent: boolean } | null {
  const settings = readSettings(account);
  const secrets = readSecrets(account);
  if (account.provider !== "IMAP" || secrets.kind !== "IMAP" || !settings.smtp) return null;
  const { username, saveToSent, ...server } = settings.smtp;
  return {
    server,
    username: username ?? settings.username ?? account.email,
    password: secrets.smtpPassword ?? secrets.password,
    saveToSent: saveToSent ?? true,
  };
}

/** Peut-on répondre depuis ce compte, et sinon pourquoi ? */
export function replyAbility(account: Pick<Account, "provider" | "settings">): { canReply: boolean; blockedReason: string | null } {
  const settings = readSettings(account);
  if (settings.demo || account.provider === "GMAIL" || settings.smtp) return { canReply: true, blockedReason: null };
  return { canReply: false, blockedReason: "Aucun serveur d'envoi (SMTP) n'est configuré pour ce compte. Ajoutez-le dans Comptes → Réglages." };
}

export function toAccountDto(a: Account): AccountDto {
  const settings = readSettings(a);
  return {
    id: a.id,
    label: a.label,
    email: a.email,
    provider: a.provider,
    color: a.color,
    enabled: a.enabled,
    status: a.status,
    lastError: a.lastError,
    lastSyncAt: a.lastSyncAt?.toISOString() ?? null,
    unreadCount: a.unreadCount,
    imap: a.provider === "IMAP" ? settings.imap : undefined,
    username: a.provider === "IMAP" ? settings.username : undefined,
    demo: settings.demo || undefined,
    senderName: a.senderName,
    signature: a.signature,
    canSend: replyAbility(a).canReply,
    smtp:
      a.provider === "IMAP" && settings.smtp
        ? { host: settings.smtp.host, port: settings.smtp.port, secure: settings.smtp.secure, username: settings.smtp.username, saveToSent: settings.smtp.saveToSent ?? true }
        : undefined,
  };
}

/** Teste les identifiants IMAP (et SMTP si fourni) sans rien enregistrer. */
export async function testImapInput(input: ImapAccountInput): Promise<{ unseen: number }> {
  const username = input.username ?? input.email;
  const result = await testImapConnection({ server: input.imap, username, password: input.password });
  if (input.smtp) {
    await verifySmtp(input.smtp, input.smtp.username ?? username, input.smtp.password ?? input.password);
  }
  return result;
}

/** Vérifie la connexion puis enregistre un compte IMAP (mot de passe chiffré). */
export async function createImapAccount(input: ImapAccountInput): Promise<Account> {
  await testImapInput(input);
  const username = input.username ?? input.email;
  const settings: AccountSettings = {
    username,
    imap: input.imap,
    smtp: input.smtp
      ? { host: input.smtp.host, port: input.smtp.port, secure: input.smtp.secure, username: input.smtp.username, saveToSent: input.smtp.saveToSent ?? true }
      : undefined,
  };
  const secrets: AccountSecrets = { kind: "IMAP", password: input.password, smtpPassword: input.smtp?.password };

  const data = {
    label: input.label,
    settings: settings as unknown as Prisma.InputJsonValue,
    credentialsEnc: encryptJson(secrets),
    enabled: true,
    status: "ACTIVE" as const,
    lastError: null,
    failCount: 0,
  };
  // Un même compte ajouté deux fois = mise à jour des identifiants (ex. mot de passe changé).
  return prisma.account.upsert({
    where: { provider_email: { provider: "IMAP", email: input.email } },
    create: { ...data, provider: "IMAP", email: input.email, color: await nextColor() },
    update: data,
  });
}

/** Enregistre (ou reconnecte) un compte Gmail après le consentement OAuth. */
export async function upsertGmailAccount(input: { label: string; email: string; refreshToken: string }): Promise<Account> {
  const data = {
    label: input.label,
    settings: {} as Prisma.InputJsonValue,
    credentialsEnc: encryptJson({ kind: "GMAIL", refreshToken: input.refreshToken } satisfies AccountSecrets),
    enabled: true,
    status: "ACTIVE" as const,
    lastError: null,
    failCount: 0,
    // On repart d'une synchro propre : l'ancien curseur peut être périmé.
    syncCursor: null,
  };
  return prisma.account.upsert({
    where: { provider_email: { provider: "GMAIL", email: input.email } },
    create: { ...data, provider: "GMAIL", email: input.email, color: await nextColor() },
    update: data,
  });
}

/**
 * Modifie un compte : nom, couleur, activation, identité d'envoi (nom + signature) et serveur SMTP.
 * Un nouveau SMTP est TESTÉ avant d'être enregistré ; son mot de passe est chiffré comme les autres secrets.
 */
export async function updateAccount(id: string, patch: AccountPatch): Promise<Account> {
  const account = await prisma.account.findUnique({ where: { id } });
  if (!account) throw notFound("Compte");

  const data: Prisma.AccountUpdateInput = {};
  if (patch.label !== undefined) data.label = patch.label;
  if (patch.color !== undefined) data.color = patch.color;
  if (patch.senderName !== undefined) data.senderName = patch.senderName?.trim() || null;
  if (patch.signature !== undefined) data.signature = patch.signature?.trim() || null;
  if (patch.enabled !== undefined) {
    data.enabled = patch.enabled;
    // Suspendre / reprendre : « En pause » tant que désactivé ; à la réactivation on repart d'un état sain.
    if (!patch.enabled) data.status = "PAUSED";
    else if (account.status === "PAUSED") Object.assign(data, { status: "ACTIVE", failCount: 0 });
  }

  if (patch.smtp !== undefined) {
    // Compte de démonstration : rien à régler (et rien à déchiffrer), avant tout test SMTP et toute écriture.
    if (readSettings(account).demo) throw new HttpError(400, DEMO_SMTP_MESSAGE);
    // Identifiants illisibles ici : 409 au texte fixe (pas un 500), avant tout test SMTP et toute écriture.
    const secrets = withReadableCredentials(account, () => readSecrets(account));
    if (account.provider !== "IMAP" || secrets.kind !== "IMAP") throw new HttpError(400, "Le serveur d'envoi ne se règle que sur les comptes IMAP (Gmail envoie via son API).");
    const settings = { ...readSettings(account) };
    if (patch.smtp === null) {
      delete settings.smtp;
      delete secrets.smtpPassword;
    } else {
      const { password, ...server } = patch.smtp;
      const username = server.username ?? settings.username ?? account.email;
      const effectivePassword = password ?? secrets.smtpPassword ?? secrets.password;
      try {
        await verifySmtp({ host: server.host, port: server.port, secure: server.secure }, username, effectivePassword);
      } catch (err) {
        throw new HttpError(422, describeMailError(err));
      }
      settings.smtp = server;
      if (password) secrets.smtpPassword = password;
    }
    data.settings = settings as unknown as Prisma.InputJsonValue;
    data.credentialsEnc = encryptJson(secrets);
  }

  return prisma.account.update({ where: { id }, data });
}
