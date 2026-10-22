/**
 * Tour des rapports SEO (worker, toutes les 5 minutes) : crée les rapports produits dont l'échéance est passée, reprend ceux
 * qui n'ont pas abouti (PDF, envoi), puis abandonne ceux qui traînent depuis plus de 3 jours.
 * Renvoie le nombre de rapports créés ou traités.
 */
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { hasRecipients } from "./notifications";
import { processRun } from "./produce";
import { dueReference, isManualRunKey, isRetryDue } from "./run-state";
import { dueRunFor, PERIOD_PRESETS, REPORT_SCHEDULES, type PeriodPreset, type ReportSchedule } from "./types";

/** Nombre maximal de rapports traités par passage ; les autres attendent le passage suivant. */
export const MAX_RUNS_PER_TICK = 5;
/** Au-delà de ce délai, un rapport encore en attente est abandonné. */
const GIVE_UP_AFTER_MS = 3 * 24 * 3_600_000;
export const GIVE_UP_MESSAGE = "Échec : le rapport n'a pas pu être produit dans le délai.";

const asSchedule = (v: string): ReportSchedule | null => ((REPORT_SCHEDULES as readonly string[]).includes(v) ? (v as ReportSchedule) : null);
const asPreset = (v: string): PeriodPreset | null => ((PERIOD_PRESETS as readonly string[]).includes(v) ? (v as PeriodPreset) : null);

const reason = (err: unknown) => (err instanceof Error ? err.message : "erreur inconnue");
const isUniqueViolation = (err: unknown): boolean => err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";

/** Crée les rapports produits (brouillons) dont l'échéance est passée et qui n'existent pas encore. Renvoie le nombre créé. */
async function createDueRuns(now: Date): Promise<number> {
  let created = 0;
  const reports = await prisma.seoReport.findMany({
    where: { schedule: { not: "none" }, site: { archivedAt: null } },
    orderBy: { createdAt: "asc" },
    select: { id: true, siteId: true, schedule: true, periodPreset: true, createdAt: true, updatedAt: true },
  });
  for (const report of reports) {
    try {
      const schedule = asSchedule(report.schedule);
      const periodPreset = asPreset(report.periodPreset);
      if (!schedule || schedule === "none" || !periodPreset) continue;
      const due = dueRunFor({ id: report.id, schedule, periodPreset, createdAt: dueReference(report) }, now);
      if (!due) continue;
      if (await prisma.seoReportRun.findUnique({ where: { dedupKey: due.dedupKey }, select: { id: true } })) continue;
      await prisma.seoReportRun.create({
        data: { reportId: report.id, siteId: report.siteId, periodStart: due.period.start, periodEnd: due.period.end, status: "DRAFT", dedupKey: due.dedupKey },
      });
      created += 1;
    } catch (err) {
      if (isUniqueViolation(err)) continue; // un autre passage a créé le même rapport en même temps
      console.error(`[rapports] création impossible pour le rapport ${report.id} : ${reason(err)}`);
    }
  }
  return created;
}

interface PendingRun {
  id: string;
  autoSend: boolean;
}

/** Abandonne les rapports en attente depuis plus de 3 jours ; renvoie ceux à reprendre, les plus anciens d'abord. */
async function pendingRuns(now: Date): Promise<PendingRun[]> {
  const candidates = await prisma.seoReportRun.findMany({
    where: { status: { in: ["DRAFT", "READY"] }, site: { archivedAt: null } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, status: true, dedupKey: true, createdAt: true, error: true, report: { select: { autoSend: true, senderAccountId: true, recipients: true } } },
  });
  const limit = now.getTime() - GIVE_UP_AFTER_MS;
  const todo: PendingRun[] = [];
  for (const run of candidates) {
    if (isManualRunKey(run.dedupKey)) continue;
    const { autoSend, senderAccountId, recipients } = run.report;
    const waitingToSend = run.status === "READY" && autoSend && senderAccountId != null && hasRecipients(recipients);
    if (run.status === "READY" && !waitingToSend) continue; // prêt, en attente de la personne : rien à faire
    if (run.createdAt.getTime() < limit) {
      await prisma.seoReportRun.updateMany({ where: { id: run.id, status: run.status }, data: { status: "FAILED", error: GIVE_UP_MESSAGE } });
      continue;
    }
    // Les nouveaux essais sont espacés (5 min, puis 30 min) : un rapport en échec attend son tour.
    if (!isRetryDue(run.error, now)) continue;
    todo.push({ id: run.id, autoSend });
  }
  return todo;
}

export async function seoReportsTick(now: Date = new Date()): Promise<number> {
  let created = 0;
  try {
    created = await createDueRuns(now);
  } catch (err) {
    console.error(`[rapports] lecture des échéances impossible : ${reason(err)}`);
  }
  let todo: PendingRun[] = [];
  try {
    todo = await pendingRuns(now);
  } catch (err) {
    console.error(`[rapports] reprise impossible : ${reason(err)}`);
  }
  let processed = 0;
  for (const run of todo.slice(0, MAX_RUNS_PER_TICK)) {
    try {
      await processRun(run.id, { now, deliver: run.autoSend });
    } catch (err) {
      console.error(`[rapports] traitement impossible pour le rapport produit ${run.id} : ${reason(err)}`);
    }
    processed += 1;
  }
  // Un rapport créé puis traité au même passage n'est compté qu'une fois ; ceux créés mais reportés au passage suivant comptent aussi.
  return Math.max(processed, created);
}
