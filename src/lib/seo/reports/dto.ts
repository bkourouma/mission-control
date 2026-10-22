/** Lignes de la base vers les objets échangés avec les écrans. Le chemin du fichier PDF n'en sort jamais. */
import type { SeoReport, SeoReportRun } from "@/generated/prisma/client";
import {
  PERIOD_PRESETS,
  REPORT_RUN_STATUSES,
  REPORT_SCHEDULES,
  REPORT_TEMPLATE_IDS,
  nextDueAt,
  parseReportBlocks,
  type PeriodPreset,
  type ReportRunStatus,
  type ReportSchedule,
  type ReportTemplateId,
  type SeoReportDto,
  type SeoReportRunDto,
} from "./types";

function oneOf<T extends string>(values: readonly T[], value: string, fallback: T): T {
  return (values as readonly string[]).includes(value) ? (value as T) : fallback;
}

/** Lit `SeoReport.recipients` sans jamais lever d'exception : un texte illisible donne une liste vide. */
export function parseRecipients(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function toReportDto(row: SeoReport, now: Date = new Date()): SeoReportDto {
  const schedule: ReportSchedule = oneOf(REPORT_SCHEDULES, row.schedule, "none");
  return {
    id: row.id,
    siteId: row.siteId,
    name: row.name,
    template: oneOf<ReportTemplateId>(REPORT_TEMPLATE_IDS, row.template, "custom"),
    blocks: parseReportBlocks(row.blocks),
    schedule,
    recipients: parseRecipients(row.recipients),
    senderAccountId: row.senderAccountId,
    autoSend: row.autoSend,
    periodPreset: oneOf<PeriodPreset>(PERIOD_PRESETS, row.periodPreset, "last_month"),
    nextDueAt: nextDueAt(schedule, now)?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toRunDto(row: SeoReportRun): SeoReportRunDto {
  return {
    id: row.id,
    reportId: row.reportId,
    siteId: row.siteId,
    periodStart: row.periodStart,
    periodEnd: row.periodEnd,
    status: oneOf<ReportRunStatus>(REPORT_RUN_STATUSES, row.status, "DRAFT"),
    summary: row.summary,
    summaryEditedAt: row.summaryEditedAt?.toISOString() ?? null,
    hasPdf: row.pdfPath !== null && row.pdfPath !== "",
    pdfBytes: row.pdfBytes,
    error: row.error,
    // Tant que le statut n'est pas SENT, `sentAt` n'est qu'une réservation d'envoi en cours : jamais exposée.
    sentAt: row.status === "SENT" ? (row.sentAt?.toISOString() ?? null) : null,
    createdAt: row.createdAt.toISOString(),
  };
}
