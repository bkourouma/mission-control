/**
 * Rappels d'échéance du plan d'actions SEO, envoyés par WhatsApp : la veille de l'échéance, puis en cas de retard.
 * Appelé par `collectSeoAlerts` (moteur d'alertes) ; l'envoi, le dédoublonnage par clé et les heures calmes restent ceux du moteur.
 * Le jour « d'aujourd'hui » est le jour calendaire local du serveur, comme pour les cartes du Kanban (`ymd`).
 * Un seul rappel de veille et un seul de retard par tâche et par échéance (la clé ne contient pas le jour courant).
 * Garde-fous contre l'avalanche au premier passage (activation, redémarrage) : un retard n'est rappelé que s'il date de
 * `MAX_OVERDUE_DAYS` jours au plus et, quand `since` est connu (début de la fenêtre du moteur), si l'échéance n'est pas
 * antérieure au jour de `since` ; au plus `MAX_REMINDERS_PER_SITE` rappels par site et par appel.
 * Ordre de priorité : les rappels de veille d'abord, puis les retards du plus ancien au plus récent. Le plafond s'applique
 * APRÈS avoir écarté les clés déjà envoyées (`AlertLog.status = "SENT"`, une seule lecture groupée par paquets) : des rappels
 * déjà notifiés ne bloquent donc pas les suivants. Une clé dont l'envoi a échoué reste candidate.
 */
import { prisma } from "@/lib/db";
import { tomorrowYmd, type PendingAlert } from "@/lib/alerts/rules";
import { truncate } from "@/lib/email/text";
import { ymd } from "@/lib/kanban";
import { isTaskDueTomorrow, isTaskOverdue } from "@/lib/seo/actions/types";
import { DEFAULT_SITE_ALERT_SETTINGS, taskReminderKey } from "@/lib/seo/alerts/types";

/** Nombre maximal de tâches rappelées par site et par appel. */
export const MAX_REMINDERS_PER_SITE = 10;

/** Taille des paquets de clés lues dans AlertLog (reste loin de la limite de variables de SQLite). */
const KEY_CHUNK = 500;

/** Un retard plus ancien que ce nombre de jours n'est plus rappelé. */
export const MAX_OVERDUE_DAYS = 7;

const frDate = (day: string) => day.split("-").reverse().join("/");
const DAY_MS = 86_400_000;
const shiftDay = (day: string, delta: number) => new Date(Date.parse(`${day}T00:00:00Z`) + delta * DAY_MS).toISOString().slice(0, 10);

/** Première échéance en retard encore rappelée : 7 jours avant aujourd'hui, jamais avant le jour de `since`. */
export function earliestOverdueDay(today: string, since?: Date): string {
  const floor = shiftDay(today, -MAX_OVERDUE_DAYS);
  if (!since) return floor;
  const sinceDay = ymd(since);
  return sinceDay > floor ? sinceDay : floor;
}

const link = (appUrl: string, path: string) => `${appUrl.replace(/\/+$/, "")}${path}`;

/** Alerte d'une tâche : « due-soon » la veille de l'échéance, « overdue » une fois l'échéance dépassée. */
export function taskReminderAlert(o: {
  phase: "due-soon" | "overdue";
  taskId: string;
  title: string;
  site: string;
  siteId: string;
  dueDate: string;
  appUrl: string;
}): PendingAlert {
  const head = o.phase === "due-soon" ? "📅 Plan d'actions SEO — échéance demain" : "⏰ Plan d'actions SEO — tâche en retard";
  return {
    key: taskReminderKey({ taskId: o.taskId, dueDate: o.dueDate, phase: o.phase }),
    kind: "seo",
    text: `${head} : « ${truncate(o.title, 80)} » (${truncate(o.site, 40)}), échéance ${frDate(o.dueDate)}\n${link(o.appUrl, `/seo/${o.siteId}/actions`)}`,
  };
}

/**
 * Rappels à envoyer. `since` : début de la fenêtre du moteur d'alertes (date d'activation) ; sans lui, seule la limite
 * de 7 jours de retard s'applique.
 */
export async function collectTaskReminders(ctx: { now: Date; appUrl: string; since?: Date }): Promise<PendingAlert[]> {
  const today = ymd(ctx.now);
  const earliest = earliestOverdueDay(today, ctx.since);

  // Une seule lecture des réglages : un site sans ligne garde les valeurs par défaut (alertes actives).
  const sites = await prisma.site.findMany({
    where: { archivedAt: null },
    select: { id: true, name: true, alertSettings: { select: { enabled: true, taskReminders: true } } },
  });
  const active = sites.filter((s) => {
    const settings = s.alertSettings ?? DEFAULT_SITE_ALERT_SETTINGS;
    return settings.enabled && settings.taskReminders;
  });
  if (active.length === 0) return [];

  // Une seule lecture des tâches : non faites, échéance de la limite de retard à demain, déjà triées par échéance.
  const tasks = await prisma.seoTask.findMany({
    where: { siteId: { in: active.map((s) => s.id) }, status: { not: "DONE" }, dueDate: { gte: earliest, lte: tomorrowYmd(ctx.now) } },
    select: { id: true, siteId: true, title: true, dueDate: true },
    orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  });

  const siteNames = new Map(active.map((s) => [s.id, s.name]));
  const candidates: { alert: PendingAlert; siteId: string; phase: "due-soon" | "overdue" }[] = [];
  for (const t of tasks) {
    const site = siteNames.get(t.siteId);
    if (site === undefined || !t.dueDate) continue;
    const open = { status: "TODO" as const, dueDate: t.dueDate };
    const phase = isTaskOverdue(open, today) ? "overdue" : isTaskDueTomorrow(open, today) ? "due-soon" : null;
    if (!phase) continue;
    candidates.push({ alert: taskReminderAlert({ phase, taskId: t.id, title: t.title, site, siteId: t.siteId, dueDate: t.dueDate, appUrl: ctx.appUrl }), siteId: t.siteId, phase });
  }
  // Veille d'abord ; le tri est stable, donc les retards restent par échéance croissante (ordre de la lecture).
  candidates.sort((x, y) => (x.phase === y.phase ? 0 : x.phase === "due-soon" ? -1 : 1));

  // Clés déjà envoyées : une seule requête groupée par paquets, jamais une requête par tâche.
  const sent = new Set<string>();
  for (let i = 0; i < candidates.length; i += KEY_CHUNK) {
    const keys = candidates.slice(i, i + KEY_CHUNK).map((c) => c.alert.key);
    const logs = await prisma.alertLog.findMany({ where: { dedupKey: { in: keys }, status: "SENT" }, select: { dedupKey: true } });
    for (const l of logs) sent.add(l.dedupKey);
  }

  const perSite = new Map<string, number>();
  const out: PendingAlert[] = [];
  for (const c of candidates) {
    if (sent.has(c.alert.key)) continue;
    const count = perSite.get(c.siteId) ?? 0;
    if (count >= MAX_REMINDERS_PER_SITE) continue;
    perSite.set(c.siteId, count + 1);
    out.push(c.alert);
  }
  return out;
}
