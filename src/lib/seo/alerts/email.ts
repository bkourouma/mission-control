/**
 * Envoi des alertes SEO par e-mail, en fin de tour d'évaluation (voir tick.ts). Désactivé par défaut : seuls les sites dont
 * l'interrupteur « Recevoir aussi les alertes par e-mail » est coché ET qui ont une adresse reçoivent quelque chose.
 *
 * Règles (celles de WhatsApp) : heures calmes globales (rien ne part, tout attend), un seul e-mail par site et par passage
 * (5 alertes détaillées au plus + une ligne « …et N autres alertes »), 6 e-mails par heure et par site, réessai après un
 * échec selon MAX_ATTEMPTS / RETRY_DELAY_MS, et AlertSettings.alertSeo coupe tout. L'alerte elle-même n'est jamais modifiée :
 * `SeoAlert.notifiedAt` reste réservé à WhatsApp. Le suivi passe par AlertLog (clés « seomail: », voir email-logic.ts).
 *
 * Compte expéditeur (aucune colonne prévue) : celui du rapport SEO le plus récent du site qui en a un ; sinon aucun envoi.
 */
import { prisma } from "@/lib/db";
import { sendFromAccount } from "@/lib/email/send";
import { MAX_ATTEMPTS, RETRY_DELAY_MS } from "@/lib/alerts/retry";
import { inQuietHours } from "@/lib/alerts/rules";
import { getAlertSettings } from "@/lib/alerts/settings";
import {
  MAIL_BATCH_KIND,
  MAIL_BATCH_PREFIX,
  MAIL_LOG_KIND,
  MAIL_MORE_PREFIX,
  MAX_AGE_MS,
  buildAlertEmail,
  mailBatchKey,
  mailKey,
  mailOverflowKey,
  normalizeAlertEmail,
  planBatch,
  selectAlerts,
  summarizeLogs,
  underHourlyLimit,
  type MailAlert,
  type MailSwitches,
} from "./email-logic";
import { ALERT_KINDS, SILENT_ALERT_WHERE } from "./types";

export const NO_SENDER_MESSAGE = "aucun compte expéditeur";
export const SEND_FAILED_MESSAGE = "L'e-mail n'a pas pu être envoyé.";

/**
 * Alertes lues au plus par site et par passage. Les journaux lus sont ceux de CES alertes (clés exactes) et les lignes de
 * débordement récentes : aucun plafond arbitraire qui ferait oublier un envoi (les débordements sont bornés par la limite
 * horaire, 6 par heure et par site). L'horloge injectée (`now`) date aussi les journaux : le délai de réessai et la limite
 * horaire restent cohérents (et testables).
 */
const MAX_READ = 200;

type Send = typeof sendFromAccount;

export interface DispatchDeps {
  now: Date;
  /** Envoi injecté (tests) ; par défaut, celui des rapports. */
  send?: Send;
  /** Adresse de l'application pour le lien ; par défaut APP_URL. */
  appUrl?: string | null;
}

export interface DispatchResult {
  /** E-mails partis. */
  sent: number;
  /** E-mails en échec. */
  failed: number;
}

/** Message d'erreur sans secret : seuls les messages d'envoi du projet (HttpError, en français) sont gardés. */
function safeError(err: unknown): string {
  if (err instanceof Error && err.name === "HttpError") {
    const message = err.message.replace(/\s+/g, " ").trim();
    if (message) return message.slice(0, 300);
  }
  return SEND_FAILED_MESSAGE;
}

async function senderAccountId(siteId: string): Promise<string | null> {
  const report = await prisma.seoReport.findFirst({
    where: { siteId, senderAccountId: { not: null } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { senderAccountId: true },
  });
  return report?.senderAccountId ?? null;
}

async function dispatchSite(
  row: { siteId: string; emailTo: string; site: { name: string }; switches: MailSwitches },
  deps: Required<Pick<DispatchDeps, "now" | "send">> & { appUrl: string | null },
): Promise<"sent" | "failed" | "none"> {
  const { now } = deps;

  const hourAgo = new Date(now.getTime() - 3_600_000);
  const batchesLastHour = await prisma.alertLog.count({
    where: { status: "SENT", dedupKey: { startsWith: `${MAIL_BATCH_PREFIX}${row.siteId}:` }, updatedAt: { gte: hourAgo } },
  });
  if (!underHourlyLimit(batchesLastHour)) return "none";

  const since = new Date(now.getTime() - MAX_AGE_MS);
  const alerts = await prisma.seoAlert.findMany({
    where: { siteId: row.siteId, status: "OPEN", firstSeenAt: { gte: since }, kind: { in: [...ALERT_KINDS] }, NOT: SILENT_ALERT_WHERE },
    select: { id: true, kind: true, title: true, severity: true, detail: true, firstSeenAt: true, dedupKey: true, rule: { select: { enabled: true } } },
    orderBy: { firstSeenAt: "asc" },
    take: MAX_READ,
  });
  if (!alerts.length) return "none";
  // Journaux de CES alertes seulement (clés exactes), plus les lignes « …et N autres » récentes, qui listent les identifiants
  // résumés : les journaux des autres sites ne peuvent plus repousser ceux du site hors de la lecture.
  const logs = await prisma.alertLog.findMany({
    where: { OR: [{ dedupKey: { in: alerts.map((a) => mailKey(a.id)) } }, { dedupKey: { startsWith: MAIL_MORE_PREFIX }, updatedAt: { gte: since } }] },
    select: { dedupKey: true, status: true, attempts: true, updatedAt: true },
  });
  const mailAlerts: MailAlert[] = alerts.map((a) => ({ ...a, ruleEnabled: a.rule ? a.rule.enabled : null }));
  const selected = selectAlerts(mailAlerts, summarizeLogs(logs, now, RETRY_DELAY_MS, MAX_ATTEMPTS, new Map(alerts.map((a) => [a.id, a.firstSeenAt]))), row.switches, now);
  if (!selected.length) return "none";

  const accountId = await senderAccountId(row.siteId);
  if (!accountId) {
    console.warn(`[alertes SEO] e-mail non envoyé pour le site ${row.siteId} : ${NO_SENDER_MESSAGE} (aucun rapport SEO n'en désigne un).`);
    return "none";
  }

  const plan = planBatch(selected);
  const { subject, text } = buildAlertEmail({ siteId: row.siteId, siteName: row.site.name, plan, appUrl: deps.appUrl });
  const entries = [
    ...plan.individual.map((a) => ({ key: mailKey(a.id), text: a.title })),
    ...(plan.overflowListed.length ? [{ key: mailOverflowKey(plan.overflowListed.map((a) => a.id)), text: `${plan.overflowListed.length} autres alertes` }] : []),
  ];

  try {
    await deps.send({ accountId, to: [row.emailTo], subject, text });
  } catch (err) {
    const message = safeError(err);
    console.error(`[alertes SEO] e-mail du site ${row.siteId} : ${message}`);
    await prisma.$transaction(
      entries.map((e) =>
        prisma.alertLog.upsert({
          where: { dedupKey: e.key },
          create: { dedupKey: e.key, kind: MAIL_LOG_KIND, text: e.text, status: "FAILED", attempts: 1, error: message, createdAt: deps.now, updatedAt: deps.now },
          update: { status: "FAILED", attempts: { increment: 1 }, error: message, updatedAt: deps.now },
        }),
      ),
    );
    return "failed";
  }

  await prisma.$transaction([
    ...entries.map((e) =>
      prisma.alertLog.upsert({
        where: { dedupKey: e.key },
        create: { dedupKey: e.key, kind: MAIL_LOG_KIND, text: e.text, status: "SENT", attempts: 1, createdAt: deps.now, updatedAt: deps.now },
        update: { status: "SENT", error: null, attempts: { increment: 1 }, updatedAt: deps.now },
      }),
    ),
    prisma.alertLog.create({ data: { dedupKey: mailBatchKey(row.siteId, now), kind: MAIL_BATCH_KIND, text: subject, status: "SENT", attempts: 1, createdAt: deps.now, updatedAt: deps.now } }),
  ]);
  return "sent";
}

/**
 * Un passage : au plus un e-mail par site actif. Ne lève jamais pour un site (une panne n'empêche pas les autres) ; les
 * erreurs inattendues remontent à l'appelant (tick.ts les journalise sans bloquer).
 */
export async function dispatchSeoAlertEmails(deps: DispatchDeps): Promise<DispatchResult> {
  const result: DispatchResult = { sent: 0, failed: 0 };
  const rows = await prisma.seoSiteAlertSettings.findMany({
    where: { enabled: true, emailEnabled: true, emailTo: { not: null }, site: { archivedAt: null } },
    include: { site: { select: { name: true } } },
    orderBy: { siteId: "asc" },
  });
  if (!rows.length) return result;

  const global = await getAlertSettings();
  if (!global.alertSeo) return result;
  if (global.quietEnabled && inQuietHours(deps.now, global.quietStart, global.quietEnd)) return result;

  const send = deps.send ?? sendFromAccount;
  const appUrl = deps.appUrl !== undefined ? deps.appUrl : (process.env.APP_URL ?? null);
  for (const row of rows) {
    const to = normalizeAlertEmail(row.emailTo);
    if (!to) continue; // adresse illisible en base : rien à envoyer
    try {
      const outcome = await dispatchSite({ siteId: row.siteId, emailTo: to, site: row.site, switches: row }, { now: deps.now, send, appUrl });
      if (outcome === "sent") result.sent++;
      else if (outcome === "failed") result.failed++;
    } catch (err) {
      console.error(`[alertes SEO] e-mail du site ${row.siteId} : ${err instanceof Error ? err.message : "erreur inconnue"}`);
    }
  }
  return result;
}
