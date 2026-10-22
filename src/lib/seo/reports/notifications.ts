/**
 * Notifications WhatsApp des rapports SEO planifiés : rapport prêt à relire, envoyé, ou en échec.
 *
 * Une notification par situation et par rapport produit (clé stable, jamais envoyée deux fois). Les rapports produits à la demande
 * ne notifient pas : la personne qui les a lancés les a sous les yeux. Le texte ne contient ni adresse e-mail, ni chemin de fichier,
 * ni message d'erreur technique.
 */
import { prisma } from "@/lib/db";
import type { PendingAlert } from "@/lib/alerts/rules";
import { truncate } from "@/lib/email/text";
import { formatDayFr } from "@/lib/seo/period";
import { isManualRunKey } from "./run-state";

/** Fenêtre d'observation par défaut : les rapports produits depuis 48 heures. */
const DEFAULT_WINDOW_MS = 48 * 3_600_000;
const NAME_MAX_CHARS = 80;
const FAILED_TEXT = "Le rapport n'a pas pu être produit ou envoyé.";

export type ReportNotificationKind = "ready" | "sent" | "failed";

/** Ce que la notification a besoin de savoir d'un rapport produit (sans donnée sensible). */
export interface NotifiableRun {
  id: string;
  status: string;
  periodStart: string;
  periodEnd: string;
  reportId: string;
  reportName: string;
  siteId: string;
  siteName: string;
  autoSend: boolean;
  hasSender: boolean;
  hasRecipients: boolean;
}

const isIsoDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);
const periodLabel = (start: string, end: string): string => (isIsoDay(start) && isIsoDay(end) ? `du ${formatDayFr(start)} au ${formatDayFr(end)}` : "");

/** Vrai si une adresse au moins figure dans la liste JSON des destinataires (liste illisible = aucune). */
export function hasRecipients(json: string): boolean {
  try {
    const list: unknown = JSON.parse(json);
    return Array.isArray(list) && list.some((v) => typeof v === "string" && v.trim() !== "");
  } catch {
    return false;
  }
}

/**
 * Situation à notifier pour un rapport produit, ou null :
 *  - READY qui attend la personne (envoi automatique désactivé, ou pas de compte expéditeur, ou pas de destinataire) : « ready » ;
 *  - READY dont l'envoi automatique va partir : null (on attend le résultat) ;
 *  - SENT : « sent » ; FAILED : « failed » ; DRAFT : null.
 */
export function notificationKindOf(run: Pick<NotifiableRun, "status" | "autoSend" | "hasSender" | "hasRecipients">): ReportNotificationKind | null {
  if (run.status === "SENT") return "sent";
  if (run.status === "FAILED") return "failed";
  if (run.status === "READY") return run.autoSend && run.hasSender && run.hasRecipients ? null : "ready";
  return null;
}

/** Notification d'un rapport produit (pure). */
export function reportNotification(run: NotifiableRun, kind: ReportNotificationKind, appUrl: string): PendingAlert {
  const name = truncate(run.reportName, NAME_MAX_CHARS);
  const site = truncate(run.siteName, NAME_MAX_CHARS);
  const period = periodLabel(run.periodStart, run.periodEnd);
  const where = period ? `${site}, ${period}` : site;
  const url = `${appUrl.replace(/\/+$/, "")}/seo/${run.siteId}/rapports/${run.reportId}`;
  switch (kind) {
    case "ready":
      return { key: `seo:report_ready:${run.id}`, kind: "seo", text: `📑 Rapport « ${name} » prêt à relire — ${where}\n${url}` };
    case "sent":
      return { key: `seo:report_sent:${run.id}`, kind: "seo", text: `📨 Rapport « ${name} » envoyé — ${where}\n${url}` };
    case "failed":
      return { key: `seo:report_failed:${run.id}`, kind: "seo", text: `⚠️ Rapport « ${name} » — ${where}\n${FAILED_TEXT}\n${url}` };
  }
}

/** Notifications des rapports planifiés créés depuis `since` (48 h par défaut), des sites non archivés, triées par date de création. */
export async function collectReportNotifications(ctx: { now: Date; appUrl: string; since?: Date }): Promise<PendingAlert[]> {
  const since = ctx.since ?? new Date(ctx.now.getTime() - DEFAULT_WINDOW_MS);
  const runs = await prisma.seoReportRun.findMany({
    where: { createdAt: { gte: since }, status: { in: ["READY", "SENT", "FAILED"] }, site: { archivedAt: null } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      status: true,
      dedupKey: true,
      periodStart: true,
      periodEnd: true,
      reportId: true,
      siteId: true,
      site: { select: { name: true } },
      report: { select: { name: true, autoSend: true, senderAccountId: true, recipients: true } },
    },
  });
  const out: PendingAlert[] = [];
  for (const r of runs) {
    if (isManualRunKey(r.dedupKey)) continue;
    const run: NotifiableRun = {
      id: r.id,
      status: r.status,
      periodStart: r.periodStart,
      periodEnd: r.periodEnd,
      reportId: r.reportId,
      reportName: r.report.name,
      siteId: r.siteId,
      siteName: r.site.name,
      autoSend: r.report.autoSend,
      hasSender: r.report.senderAccountId != null,
      hasRecipients: hasRecipients(r.report.recipients),
    };
    const kind = notificationKindOf(run);
    if (kind) out.push(reportNotification(run, kind, ctx.appUrl));
  }
  return out;
}
