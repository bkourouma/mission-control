import { prisma } from "@/lib/db";
import { sendEventMessages } from "@/lib/crm/outreach";
import { DEFAULT_TEMPLATES } from "@/lib/crm/core";

/**
 * Tâche d'automatisation des relances événementielles :
 * 1. Rappel J-1 : Envoie automatiquement le rappel aux confirmés (ACCEPTED, MAYBE) pour les événements démarrant dans les prochaines 24h à 48h.
 * 2. Remerciement J+1 : Envoie automatiquement un message de remerciement aux participants pointés présents (ATTENDED) pour les événements terminés depuis moins de 48h.
 */
export async function runEventAutomationsTick(): Promise<{ remindersSent: number; thanksSent: number }> {
  let remindersSent = 0;
  let thanksSent = 0;
  const now = new Date();

  // Premier compte actif disponible comme expéditeur par défaut
  const defaultAccount = await prisma.account.findFirst({ where: { enabled: true } });
  if (!defaultAccount) return { remindersSent: 0, thanksSent: 0 };

  // 1. Événements de demain (J-1) : fenêtre entre 20h et 36h dans le futur
  const in20h = new Date(now.getTime() + 20 * 3600_000);
  const in36h = new Date(now.getTime() + 36 * 3600_000);

  const upcomingEvents = await prisma.event.findMany({
    where: {
      status: "OPEN",
      startsAt: { gte: in20h, lte: in36h },
    },
    select: { id: true, title: true },
  });

  for (const ev of upcomingEvents) {
    try {
      const res = await sendEventMessages(ev.id, {
        kind: "REMINDER",
        channel: "EMAIL",
        audience: "CONFIRMED",
        accountId: defaultAccount.id,
        subject: DEFAULT_TEMPLATES.REMINDER.subject,
        body: DEFAULT_TEMPLATES.REMINDER.body,
      });
      remindersSent += res.sent + res.simulated;
    } catch (err) {
      console.error(`[crm-automation] Erreur rappel J-1 pour event ${ev.id}:`, err);
    }
  }

  // 2. Événements d'hier (J+1) : terminés depuis 12h à 36h
  const past12h = new Date(now.getTime() - 12 * 3600_000);
  const past36h = new Date(now.getTime() - 36 * 3600_000);

  const pastEvents = await prisma.event.findMany({
    where: {
      status: "DONE",
      startsAt: { gte: past36h, lte: past12h },
    },
    select: { id: true, title: true },
  });

  for (const ev of pastEvents) {
    try {
      const res = await sendEventMessages(ev.id, {
        kind: "THANKS",
        channel: "EMAIL",
        audience: "ATTENDED",
        accountId: defaultAccount.id,
        subject: DEFAULT_TEMPLATES.THANKS.subject,
        body: DEFAULT_TEMPLATES.THANKS.body,
      });
      thanksSent += res.sent + res.simulated;
    } catch (err) {
      console.error(`[crm-automation] Erreur remerciement J+1 pour event ${ev.id}:`, err);
    }
  }

  return { remindersSent, thanksSent };
}
