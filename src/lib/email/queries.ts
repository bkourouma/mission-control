import type { Account, Email, Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { replyAbility, toAccountDto } from "@/lib/email/accounts";
import type { Priority } from "@/lib/email/types";
import type { AttachmentDto, EmailDetail, EmailListItem, EmailPage, EmailSort, EmailStatusFilter, StatsDto } from "@/lib/types";

type EmailWithAccount = Email & { account: Pick<Account, "label" | "color" | "provider" | "email" | "signature" | "senderName" | "settings"> };

export const accountSelect = { label: true, color: true, provider: true, email: true, signature: true, senderName: true, settings: true } as const;
const asStrings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

function asAttachments(v: unknown): AttachmentDto[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((a, index) =>
    a && typeof a === "object" && typeof (a as { filename?: unknown }).filename === "string"
      ? [{ index, filename: (a as AttachmentDto).filename, mimeType: String((a as AttachmentDto).mimeType ?? "application/octet-stream"), size: Number((a as AttachmentDto).size) || 0 }]
      : [],
  );
}

export function toListItem(e: EmailWithAccount): EmailListItem {
  return {
    id: e.id,
    accountId: e.accountId,
    accountLabel: e.account.label,
    accountColor: e.account.color,
    provider: e.account.provider,
    fromName: e.fromName,
    fromAddress: e.fromAddress,
    subject: e.subject,
    summary: e.summary,
    receivedAt: e.receivedAt.toISOString(),
    isRead: e.isRead,
    isStarred: e.isStarred,
    hasAttachments: e.hasAttachments,
    priority: e.priority,
    workflow: e.workflow,
  };
}

function webUrl(e: EmailWithAccount): string | null {
  if (e.account.provider !== "GMAIL") return null;
  // Lien profond Gmail : ouvre le fil dans le bon compte (u/<adresse>).
  return `https://mail.google.com/mail/u/${encodeURIComponent(e.account.email)}/#inbox/${e.threadId ?? e.remoteId}`;
}

export function toDetail(e: EmailWithAccount): EmailDetail {
  return {
    ...toListItem(e),
    bodyText: e.bodyText,
    bodyHtml: e.bodyHtml,
    attachments: asAttachments(e.attachments),
    cc: [],
    reply: { ...replyAbility(e.account), signature: e.account.signature, senderName: e.account.senderName, accountEmail: e.account.email },
    to: asStrings(e.toAddresses),
    urgencyScore: e.urgencyScore,
    urgencyReasons: asStrings(e.urgencyReasons),
    labels: asStrings(e.labels),
    webUrl: webUrl(e),
  };
}

export interface EmailFilters {
  accountId?: string;
  priority?: Priority[];
  status?: EmailStatusFilter;
  q?: string;
  /** Vue « importants » de l'accueil : priorité haute/urgente OU marqué « nécessite action ». */
  important?: boolean;
}

function buildWhere(f: EmailFilters): Prisma.EmailWhereInput {
  const and: Prisma.EmailWhereInput[] = [{ isArchived: false }, { account: { enabled: true } }];
  if (f.accountId) and.push({ accountId: f.accountId });
  if (f.priority?.length) and.push({ priority: { in: f.priority } });
  switch (f.status) {
    case "unread":
      and.push({ isRead: false });
      break;
    case "read":
      and.push({ isRead: true });
      break;
    case "needs_action":
      and.push({ workflow: "NEEDS_ACTION" });
      break;
    case "waiting":
      and.push({ workflow: "WAITING" });
      break;
  }
  if (f.important) and.push({ OR: [{ priority: { in: ["HIGH", "URGENT"] } }, { workflow: "NEEDS_ACTION" }] });
  if (f.q) {
    and.push({
      OR: [
        { subject: { contains: f.q } },
        { fromAddress: { contains: f.q } },
        { fromName: { contains: f.q } },
        { snippet: { contains: f.q } },
        { bodyText: { contains: f.q } },
      ],
    });
  }
  return { AND: and };
}

const ORDER: Record<EmailSort, Prisma.EmailOrderByWithRelationInput[]> = {
  recent: [{ receivedAt: "desc" }, { id: "desc" }],
  // `id` en dernier départage les ex æquo : l'ordre est total, donc la pagination par curseur reste stable.
  urgency: [{ urgencyScore: "desc" }, { receivedAt: "desc" }, { id: "desc" }],
};

/** Boîte globale : tous comptes confondus, pagination par curseur. */
export async function listEmails(
  filters: EmailFilters,
  opts: { limit: number; cursor?: string; sort?: EmailSort },
): Promise<EmailPage> {
  const rows = await prisma.email.findMany({
    where: buildWhere(filters),
    orderBy: ORDER[opts.sort ?? "recent"],
    take: opts.limit + 1,
    ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
    include: { account: { select: accountSelect } },
  });
  const hasMore = rows.length > opts.limit;
  const page = hasMore ? rows.slice(0, opts.limit) : rows;
  return { items: page.map(toListItem), nextCursor: hasMore ? page[page.length - 1].id : null };
}

export async function getEmail(id: string): Promise<EmailDetail | null> {
  const row = await prisma.email.findUnique({ where: { id }, include: { account: { select: accountSelect } } });
  return row ? toDetail(row) : null;
}

/** Compteurs du bandeau / de la barre latérale. Le non-lu par compte vient du serveur distant (fiable). */
export async function getStats(): Promise<StatsDto> {
  const [accounts, urgentUnread, needsAction] = await Promise.all([
    prisma.account.findMany({ orderBy: { createdAt: "asc" } }),
    prisma.email.count({ where: { isArchived: false, isRead: false, priority: "URGENT", account: { enabled: true } } }),
    prisma.email.count({ where: { isArchived: false, workflow: "NEEDS_ACTION", account: { enabled: true } } }),
  ]);
  return {
    totalUnread: accounts.filter((a) => a.enabled).reduce((sum, a) => sum + a.unreadCount, 0),
    urgentUnread,
    needsAction,
    accounts: accounts.map(toAccountDto),
  };
}
