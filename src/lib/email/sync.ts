import type { Account, Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { getEnv, getVipSenders } from "@/lib/env";
import { analyzeEmail } from "@/lib/email/analyze";
import { describeMailError, isAuthFailure } from "@/lib/email/errors";
import { providerFor } from "@/lib/email/provider";
import type { NormalizedMessage, SyncOutcome } from "@/lib/email/types";

/**
 * Orchestrateur de synchronisation : SEUL endroit qui écrit les emails en base.
 * Appelé par le worker (toutes les N secondes / à chaque événement IDLE) et par le bouton « Synchroniser ».
 */

const LEASE_MS = 5 * 60_000;
/** Nombre de messages récents comparés au serveur à chaque synchro (détection lu / supprimé ailleurs). */
const KNOWN_WINDOW = 300;

export interface SyncResult {
  accountId: string;
  ok: boolean;
  skipped?: "locked" | "not-found";
  created: number;
  updated: number;
  removed: number;
  /** Nouveaux emails classés URGENT (pour d'éventuelles alertes). */
  urgentCreated: number;
  unreadCount: number;
  error?: string;
}

const empty = (accountId: string, extra: Partial<SyncResult> = {}): SyncResult => ({
  accountId,
  ok: true,
  created: 0,
  updated: 0,
  removed: 0,
  urgentCreated: 0,
  unreadCount: 0,
  ...extra,
});

/** Verrou souple en base : deux processus (web + worker) ne synchronisent jamais le même compte en même temps. */
async function acquireLease(accountId: string): Promise<boolean> {
  const now = new Date();
  const { count } = await prisma.account.updateMany({
    where: { id: accountId, OR: [{ syncLeaseUntil: null }, { syncLeaseUntil: { lt: now } }] },
    data: { syncLeaseUntil: new Date(now.getTime() + LEASE_MS), lastAttemptAt: now },
  });
  return count === 1;
}

export function emailFieldsFor(m: NormalizedMessage, account: Account) {
  const a = analyzeEmail(
    {
      subject: m.subject,
      fromName: m.fromName,
      fromAddress: m.fromAddress,
      to: m.to,
      bodyText: m.bodyText,
      snippet: m.snippet,
      labels: m.labels,
      isBulk: m.isBulk,
      isStarred: m.isStarred,
      accountEmail: account.email,
    },
    { vipSenders: getVipSenders() },
  );
  return {
    threadId: m.threadId ?? null,
    messageId: m.messageId ?? null,
    fromName: m.fromName ?? null,
    fromAddress: m.fromAddress,
    toAddresses: m.to as Prisma.InputJsonValue,
    subject: m.subject,
    snippet: m.snippet,
    summary: a.summary,
    bodyText: m.bodyText,
    bodyHtml: m.bodyHtml ?? null,
    hasAttachments: m.hasAttachments,
    attachments: m.attachments as unknown as Prisma.InputJsonValue,
    labels: m.labels as Prisma.InputJsonValue,
    receivedAt: m.receivedAt,
    isRead: m.isRead,
    isStarred: m.isStarred,
    isArchived: false,
    priority: a.priority,
    urgencyScore: a.score,
    urgencyReasons: a.reasons as Prisma.InputJsonValue,
  };
}

/** Écrit le résultat d'une synchro en une seule transaction. `workflow` (choix utilisateur) n'est jamais modifié. */
async function persist(account: Account, outcome: SyncOutcome) {
  const existing = new Set(
    (
      await prisma.email.findMany({
        where: { accountId: account.id, folder: "INBOX", remoteId: { in: outcome.upserts.map((m) => m.remoteId) } },
        select: { remoteId: true },
      })
    ).map((e) => e.remoteId),
  );

  let urgentCreated = 0;
  const ops: Prisma.PrismaPromise<unknown>[] = [];

  // Suppressions d'abord : si un identifiant est réutilisé (UIDVALIDITY changé), l'upsert ci-dessous le ressuscite.
  if (outcome.removedRemoteIds.length) {
    ops.push(
      prisma.email.updateMany({
        where: { accountId: account.id, folder: "INBOX", remoteId: { in: outcome.removedRemoteIds } },
        data: { isArchived: true },
      }),
    );
  }
  for (const f of outcome.flagUpdates) {
    ops.push(
      prisma.email.updateMany({
        where: { accountId: account.id, folder: "INBOX", remoteId: f.remoteId },
        data: {
          isRead: f.isRead,
          isStarred: f.isStarred,
          ...(f.labels ? { labels: f.labels as Prisma.InputJsonValue } : {}),
        },
      }),
    );
  }
  for (const m of outcome.upserts) {
    const fields = emailFieldsFor(m, account);
    if (!existing.has(m.remoteId) && fields.priority === "URGENT" && !m.isRead) urgentCreated++;
    ops.push(
      prisma.email.upsert({
        where: { accountId_folder_remoteId: { accountId: account.id, folder: m.folder, remoteId: m.remoteId } },
        create: { accountId: account.id, folder: m.folder, remoteId: m.remoteId, ...fields },
        update: fields,
      }),
    );
  }
  if (ops.length) await prisma.$transaction(ops);

  return { created: outcome.upserts.length - existing.size, updated: existing.size + outcome.flagUpdates.length, urgentCreated };
}

export async function syncAccount(accountId: string): Promise<SyncResult> {
  if (!(await acquireLease(accountId))) return empty(accountId, { skipped: "locked" });

  const account = await prisma.account.findUnique({ where: { id: accountId } });
  if (!account) return empty(accountId, { skipped: "not-found" });

  try {
    const env = getEnv();
    const known = await prisma.email.findMany({
      where: { accountId, folder: "INBOX", isArchived: false },
      orderBy: { receivedAt: "desc" },
      take: KNOWN_WINDOW,
      select: { remoteId: true, isRead: true, isStarred: true },
    });

    // Identifiants illisibles : texte fixe en lastError (jamais le message brut, qui pourrait citer un fragment du secret).
    const outcome = await providerFor(account, "rien n'a été synchronisé").sync({
      cursor: account.syncCursor,
      known,
      initialDays: env.INITIAL_SYNC_DAYS,
      initialMax: env.INITIAL_SYNC_MAX_MESSAGES,
    });
    const stats = await persist(account, outcome);

    await prisma.account.update({
      where: { id: accountId },
      data: {
        syncCursor: outcome.cursor,
        unreadCount: outcome.unreadCount,
        lastSyncAt: new Date(),
        lastError: null,
        failCount: 0,
        status: "ACTIVE",
        syncLeaseUntil: null,
      },
    });
    return { accountId, ok: true, removed: outcome.removedRemoteIds.length, unreadCount: outcome.unreadCount, ...stats };
  } catch (err) {
    const message = describeMailError(err);
    await prisma.account.update({
      where: { id: accountId },
      data: {
        status: err instanceof Error && (err.name === "MailAuthError" || isAuthFailure(err)) ? "NEEDS_REAUTH" : "ERROR",
        lastError: message,
        failCount: { increment: 1 },
        syncLeaseUntil: null,
      },
    });
    return empty(accountId, { ok: false, error: message, unreadCount: account.unreadCount });
  }
}

/**
 * Comptes à synchroniser maintenant. Après des échecs, l'attente double à chaque fois (2, 4, 8… × l'intervalle,
 * plafonnée à 30×) pour ne pas marteler un serveur — ni faire bloquer un compte à force de mauvais mots de passe.
 * Les comptes « reconnexion requise » sont laissés tranquilles jusqu'à action de l'utilisateur.
 */
export async function listDueAccounts(intervalMs: number, now = new Date()): Promise<Account[]> {
  const accounts = await prisma.account.findMany({ where: { enabled: true, status: { not: "NEEDS_REAUTH" } } });
  return accounts.filter((a) => {
    if (a.syncLeaseUntil && a.syncLeaseUntil > now) return false;
    const wait = intervalMs * (a.failCount > 0 ? Math.min(2 ** a.failCount, 30) : 1);
    return !a.lastAttemptAt || now.getTime() - a.lastAttemptAt.getTime() >= wait;
  });
}

/** Nettoyage : supprime les emails archivés depuis longtemps et sans suivi (garde la base légère). */
export async function pruneOldEmails(olderThanDays = 90): Promise<number> {
  const cutoff = new Date(Date.now() - olderThanDays * 86_400_000);
  const { count } = await prisma.email.deleteMany({
    where: { isArchived: true, workflow: "NONE", receivedAt: { lt: cutoff } },
  });
  return count;
}
