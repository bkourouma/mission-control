import { CONTACT_STATUSES, fullName, type ContactSourceKey, type ContactStatusKey } from "@/lib/crm/core";
import type { CrmOverviewDto } from "@/lib/crm/dto";
import { listEvents } from "@/lib/crm/events";
import { prisma } from "@/lib/db";

/** Tableau de bord du CRM : entonnoir, relances du jour, prochains événements, dernière activité. */
export async function getCrmOverview(): Promise<CrmOverviewDto> {
  const now = new Date();
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000);
  const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  const live = { archivedAt: null } as const;

  const [statusGroups, sourceGroups, newThisWeek, optedOut, due, upcomingEvents, recent] = await Promise.all([
    prisma.contact.groupBy({ by: ["status"], where: live, _count: { _all: true } }),
    prisma.contact.groupBy({ by: ["source"], where: live, _count: { _all: true } }),
    prisma.contact.count({ where: { ...live, createdAt: { gte: weekAgo } } }),
    prisma.contact.count({ where: { ...live, optOutAt: { not: null } } }),
    prisma.contact.findMany({
      where: { ...live, nextActionAt: { lte: endOfToday }, status: { notIn: ["WON", "LOST"] } },
      orderBy: { nextActionAt: "asc" },
      take: 8,
      select: { id: true, firstName: true, lastName: true, company: true, nextAction: true, nextActionAt: true },
    }),
    listEvents({ when: "upcoming" }),
    prisma.contactActivity.findMany({ orderBy: { createdAt: "desc" }, take: 10, include: { contact: { select: { firstName: true, lastName: true } }, event: { select: { title: true } } } }),
  ]);

  const byStatus = Object.fromEntries(CONTACT_STATUSES.map((s) => [s, 0])) as Record<ContactStatusKey, number>;
  for (const g of statusGroups) byStatus[g.status] = g._count._all;
  const total = Object.values(byStatus).reduce((a, b) => a + b, 0);

  return {
    totals: { contacts: total, open: total - byStatus.WON - byStatus.LOST, won: byStatus.WON, optedOut, newThisWeek },
    byStatus,
    bySource: sourceGroups.map((g) => ({ source: g.source as ContactSourceKey, count: g._count._all })).sort((a, b) => b.count - a.count),
    followUps: due.map((c) => ({
      id: c.id,
      name: fullName(c),
      company: c.company,
      nextAction: c.nextAction,
      nextActionAt: (c.nextActionAt as Date).toISOString(),
      overdue: (c.nextActionAt as Date) < new Date(now.getFullYear(), now.getMonth(), now.getDate()),
    })),
    upcomingEvents: upcomingEvents.slice(0, 4),
    recentActivity: recent.map((a) => ({
      id: a.id,
      kind: a.kind,
      summary: a.summary,
      eventId: a.eventId,
      eventTitle: a.event?.title ?? null,
      createdAt: a.createdAt.toISOString(),
      contactId: a.contactId,
      contactName: fullName(a.contact),
    })),
  };
}
