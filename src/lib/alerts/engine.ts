import type { AlertSettings } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { readSettings } from "@/lib/email/accounts";
import { ymd } from "@/lib/kanban";
import { listProjects } from "@/lib/projects";
import { DEMO_TAG } from "@/lib/digest";
import {
  cardBlockedAlert,
  cardOverdueAlert,
  ciFailedAlerts,
  composeDigest,
  dueSoonAlerts,
  emailAlert,
  inQuietHours,
  morningDigestAlert,
  staleAlerts,
  taskErrorAlert,
  vpsOfflineAlert,
  type PendingAlert,
} from "@/lib/alerts/rules";
import { effectiveRecipient, getAlertSettings } from "@/lib/alerts/settings";
import { readGatewayConfig, sendWhatsApp, WhatsAppError } from "@/lib/alerts/whatsapp";
import { MAX_ATTEMPTS, RETRY_DELAY_MS } from "@/lib/alerts/retry";
import { collectSeoAlerts } from "@/lib/seo/alerts/collect";
import { collectAutopilotAlerts } from "@/lib/seo/autopilote/notifications";
import { collectYoutubeAlerts } from "@/lib/youtube/alerts";

/**
 * Moteur d'alertes, appelé par le worker toutes les 30 s.
 *  1. repère les situations NOUVELLES (postérieures à l'activation, de moins de 12 h) ;
 *  2. retire celles déjà envoyées (journal AlertLog, clé unique) ;
 *  3. envoie UN message (regroupé par section) — sauf heures calmes ou limite horaire, où tout attend ;
 *  4. journalise ; en cas d'échec, réessaie jusqu'à 3 fois (5 min d'écart).
 * Avec le fournisseur « openclaw », « envoyer » = mettre le message en file d'attente (voir outbox.ts) : c'est
 * `sendWhatsApp` qui crée alors le message sortant, le moteur n'en ajoute pas un second.
 */

const MAX_AGE_MS = 12 * 3_600_000; // une situation plus vieille que ça n'est plus une « alerte »
const MAX_MESSAGES_PER_HOUR = 6;
const VPS_TIMEOUT_MS = 5 * 60_000;

export type RunStatus = "disabled" | "no-gateway" | "no-recipient" | "quiet" | "rate-limited" | "idle" | "sent" | "failed";
export interface RunResult {
  status: RunStatus;
  count?: number;
  error?: string;
}

/** Toutes les situations d'alerte actuellement vraies (avant dédoublonnage). */
export async function collectAlerts(settings: AlertSettings, now = new Date()): Promise<PendingAlert[]> {
  const appUrl = getEnv().APP_URL;
  const since = new Date(Math.max(settings.enabledSince?.getTime() ?? 0, now.getTime() - MAX_AGE_MS));
  const out: PendingAlert[] = [];

  if (settings.alertEmail) {
    const min = settings.emailMinPriority === "URGENT" ? (["URGENT"] as const) : (["HIGH", "URGENT"] as const);
    const emails = await prisma.email.findMany({
      where: { isArchived: false, isRead: false, createdAt: { gte: since }, priority: { in: [...min] }, account: { enabled: true } },
      include: { account: { select: { label: true, settings: true } } },
      orderBy: { receivedAt: "desc" },
      take: 30,
    });
    for (const e of emails) {
      if (readSettings(e.account).demo) continue; // les comptes de démonstration n'alertent jamais
      out.push(
        emailAlert({ id: e.id, priority: e.priority === "URGENT" ? "URGENT" : "HIGH", from: e.fromName ?? e.fromAddress, subject: e.subject, summary: e.summary, account: e.account.label, appUrl }),
      );
    }
  }

  if (settings.alertBlocked) {
    const cards = await prisma.milestone.findMany({
      where: { status: "BLOCKED", updatedAt: { gte: since }, project: { status: "ACTIVE", NOT: { name: { endsWith: DEMO_TAG } } } },
      include: { project: { select: { name: true } } },
      take: 30,
    });
    for (const c of cards) out.push(cardBlockedAlert({ id: c.id, title: c.title, project: c.project.name, blocker: c.blocker, appUrl, projectId: c.projectId }));
  }

  if (settings.alertOverdue) {
    // Devient « en retard » le lendemain de l'échéance ; on ne remonte pas les retards antérieurs à l'activation.
    // Fenêtre propre (3 jours) : un retard apparu la nuit reste signalable même si l'envoi a été différé (heures calmes, panne).
    const today = ymd(now);
    const from = ymd(new Date(Math.max(settings.enabledSince?.getTime() ?? 0, now.getTime() - 3 * 86_400_000)));
    const cards = await prisma.milestone.findMany({
      where: { status: { not: "DONE" }, dueDate: { not: null, gte: new Date(`${from}T00:00:00Z`) }, project: { status: "ACTIVE", NOT: { name: { endsWith: DEMO_TAG } } } },
      include: { project: { select: { name: true } } },
      take: 60,
    });
    for (const c of cards) {
      const dueDay = c.dueDate?.toISOString().slice(0, 10);
      if (dueDay && dueDay < today) out.push(cardOverdueAlert({ id: c.id, title: c.title, project: c.project.name, dueDay, appUrl, projectId: c.projectId }));
    }
  }

  if (settings.alertTaskError) {
    const tasks = await prisma.openClawTask.findMany({
      // `externalId` peut être NULL : en SQL « NULL n'est pas différent de 'demo-%' », d'où le OR explicite.
      where: { status: "ERROR", updatedAt: { gte: since }, OR: [{ externalId: null }, { NOT: { externalId: { startsWith: "demo-" } } }] },
      take: 30,
    });
    for (const t of tasks) out.push(taskErrorAlert({ id: t.id, name: t.name, message: t.message }));
  }

  if (settings.alertVpsOffline) {
    const hb = await prisma.systemHeartbeat.findFirst({ where: { NOT: { source: "demo" } }, orderBy: { receivedAt: "desc" } });
    // Uniquement si le VPS s'est tu APRÈS l'activation (sinon, on alerterait sur un état ancien).
    if (hb && hb.receivedAt >= since && now.getTime() - hb.receivedAt.getTime() > VPS_TIMEOUT_MS) {
      out.push(vpsOfflineAlert({ heartbeatId: hb.id, silentMinutes: Math.round((now.getTime() - hb.receivedAt.getTime()) / 60_000) }));
    }
  }

  // Règles « code » et résumé : un seul chargement des projets (dépôts, CI, dernier commit) pour les trois.
  const digestWanted = settings.morningDigest;
  if (settings.alertCiFailed || settings.alertStale || digestWanted) {
    const projects = await listProjects();
    if (settings.alertCiFailed) out.push(...ciFailedAlerts(projects, { since, appUrl }));
    if (settings.alertStale) out.push(...staleAlerts(projects, { now, enabledSince: settings.enabledSince, appUrl }));
    if (digestWanted) {
      const digest = morningDigestAlert(projects, { now, appUrl, digestTime: settings.digestTime, enabledSince: settings.enabledSince });
      if (digest) out.push(digest);
    }
  }

  if (settings.alertDueSoon) {
    // Le dueDate est enregistré à minuit UTC : on prend large (± 1 jour) et la règle pure tranche sur le jour calendaire.
    const cards = await prisma.milestone.findMany({
      where: {
        status: { not: "DONE" },
        dueDate: { gte: new Date(now.getTime() - 86_400_000), lte: new Date(now.getTime() + 3 * 86_400_000) },
        project: { status: "ACTIVE", NOT: { name: { endsWith: DEMO_TAG } } },
      },
      include: { project: { select: { name: true } } },
      take: 100,
    });
    out.push(...dueSoonAlerts(cards.map((c) => ({ id: c.id, title: c.title, status: c.status, dueDate: c.dueDate, projectId: c.projectId, project: c.project.name })), { now, appUrl }));
  }

  if (settings.alertYoutube || settings.youtubeWeekly) {
    // Une panne côté YouTube ne doit pas empêcher les autres alertes de partir.
    out.push(...(await collectYoutubeAlerts(settings, { now, since, appUrl }).catch((err) => (console.error("[alertes] YouTube :", (err as Error).message), []))));
  }

  if (settings.alertSeo) {
    // Même principe : une panne côté SEO n'empêche pas les autres alertes de partir.
    out.push(...(await collectSeoAlerts(settings, { now, since, appUrl }).catch((err) => (console.error("[alertes] SEO :", (err as Error).message), []))));
  }

  if (settings.alertAutopilot || settings.autopilotWeekly) {
    // Même principe : une panne côté autopilote n'empêche pas les autres alertes de partir.
    out.push(...(await collectAutopilotAlerts(settings, { now, since, appUrl }).catch((err) => (console.error("[alertes] Autopilote :", (err as Error).message), []))));
  }
  return out;
}

/** Retire ce qui a déjà été envoyé, ou échoué trop récemment / trop souvent pour réessayer. */
async function dropAlreadyHandled(alerts: PendingAlert[], now: Date): Promise<PendingAlert[]> {
  if (!alerts.length) return [];
  const logs = await prisma.alertLog.findMany({ where: { dedupKey: { in: alerts.map((a) => a.key) } } });
  const byKey = new Map(logs.map((l) => [l.dedupKey, l]));
  return alerts.filter((a) => {
    const log = byKey.get(a.key);
    if (!log) return true;
    if (log.status === "SENT") return false;
    return log.attempts < MAX_ATTEMPTS && now.getTime() - log.updatedAt.getTime() >= RETRY_DELAY_MS;
  });
}

export async function runAlerts(now = new Date()): Promise<RunResult> {
  const settings = await getAlertSettings();
  if (!settings.enabled) return { status: "disabled" };

  const { config } = readGatewayConfig();
  if (!config) return { status: "no-gateway" };
  const to = effectiveRecipient(settings);
  if (!to) return { status: "no-recipient" };
  if (settings.quietEnabled && inQuietHours(now, settings.quietStart, settings.quietEnd)) return { status: "quiet" };

  const sentLastHour = await prisma.whatsAppMessage.count({ where: { direction: "OUTBOUND", isAlert: true, receivedAt: { gte: new Date(now.getTime() - 3_600_000) } } });
  if (sentLastHour >= MAX_MESSAGES_PER_HOUR) return { status: "rate-limited" };

  const pending = await dropAlreadyHandled(await collectAlerts(settings, now), now);
  if (!pending.length) return { status: "idle" };

  const text = composeDigest(pending, getEnv().APP_URL);
  try {
    await sendWhatsApp(to, text, config);
  } catch (err) {
    const message = err instanceof WhatsAppError ? err.message : `Erreur inattendue : ${(err as Error).message}`;
    await prisma.$transaction(
      pending.map((a) =>
        prisma.alertLog.upsert({
          where: { dedupKey: a.key },
          create: { dedupKey: a.key, kind: a.kind, text: a.text, status: "FAILED", attempts: 1, error: message },
          update: { status: "FAILED", attempts: { increment: 1 }, error: message },
        }),
      ),
    );
    return { status: "failed", count: pending.length, error: message };
  }

  await prisma.$transaction([
    ...pending.map((a) =>
      prisma.alertLog.upsert({
        where: { dedupKey: a.key },
        create: { dedupKey: a.key, kind: a.kind, text: a.text, status: "SENT", attempts: 1 },
        update: { status: "SENT", error: null, attempts: { increment: 1 } },
      }),
    ),
    // Visible dans le bloc « Alertes & échanges WhatsApp » de l'accueil.
    // (Avec « openclaw », `sendWhatsApp` l'a déjà créé — en attente d'envoi : pas de doublon.)
    ...(config.provider === "openclaw" ? [] : [prisma.whatsAppMessage.create({ data: { direction: "OUTBOUND", contact: to, body: text, isAlert: true, handled: true } })]),
  ]);
  return { status: "sent", count: pending.length };
}
