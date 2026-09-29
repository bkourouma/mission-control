import type { Account, Prisma } from "@/generated/prisma/client";
import { decryptJson, encryptJson } from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { GmailProvider } from "@/lib/email/gmail";
import { ImapProvider, testImapConnection, type ImapConnection } from "@/lib/email/imap";
import { verifySmtp } from "@/lib/email/smtp";
import type { AccountSecrets, AccountSettings, MailProvider } from "@/lib/email/types";
import type { AccountDto } from "@/lib/types";
import type { ImapAccountInput } from "@/lib/schemas";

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
    throw new Error("Ce compte n'est pas un compte IMAP.");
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
}

/** Construit le bon connecteur (Gmail ou IMAP) pour un compte. */
export function createProviderFor(account: Account): MailProvider {
  if (readSettings(account).demo) return new DemoProvider(account);
  if (account.provider === "GMAIL") {
    const secrets = readSecrets(account);
    if (secrets.kind !== "GMAIL") throw new Error("Identifiants Gmail invalides.");
    return new GmailProvider(secrets.refreshToken);
  }
  return new ImapProvider(imapConnectionFor(account));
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
    smtp: input.smtp ? { host: input.smtp.host, port: input.smtp.port, secure: input.smtp.secure, username: input.smtp.username } : undefined,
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
