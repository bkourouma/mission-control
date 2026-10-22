/**
 * Gestion des rapports SEO : création, lecture, modification, suppression, et lecture des rapports produits.
 * Chaque fonction vérifie l'appartenance au site : un rapport ou un rapport produit d'un autre site est « introuvable ».
 * Aucun objet renvoyé ne contient le chemin du fichier PDF (voir `findOwnedRun` pour l'usage réservé au serveur).
 */
import type { SeoReportRun } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { HttpError, notFound } from "@/lib/http";
import { toReportDto, toRunDto } from "./dto";
import { deleteReportPdf } from "./pdf/store";
import { MAX_REPORTS_PER_SITE, resolveReportCreate, type ReportCreate, type ReportUpdate, type SeoReportDto, type SeoReportRunDto } from "./types";

export const DEFAULT_RUNS_LIMIT = 50;
export const MAX_RUNS_LIMIT = 200;

const REPORT_NOT_FOUND = "Rapport introuvable.";
const RUN_NOT_FOUND = "Rapport produit introuvable.";

async function assertSenderAccount(accountId: string | null | undefined): Promise<void> {
  if (!accountId) return;
  const account = await prisma.account.findUnique({ where: { id: accountId }, select: { id: true } });
  if (!account) throw new HttpError(400, "Ce compte e-mail n'existe pas.");
}

async function findOwnedReport(siteId: string, reportId: string) {
  const row = await prisma.seoReport.findFirst({ where: { id: reportId, siteId } });
  if (!row) throw new HttpError(404, REPORT_NOT_FOUND);
  return row;
}

export async function listReports(siteId: string): Promise<Array<{ report: SeoReportDto; lastRun: SeoReportRunDto | null }>> {
  const rows = await prisma.seoReport.findMany({ where: { siteId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
  if (rows.length === 0) return [];
  const runs = await prisma.seoReportRun.findMany({
    where: { siteId, reportId: { in: rows.map((r) => r.id) } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  const lastByReport = new Map<string, SeoReportRun>();
  for (const run of runs) if (!lastByReport.has(run.reportId)) lastByReport.set(run.reportId, run);
  const now = new Date();
  return rows.map((row) => {
    const last = lastByReport.get(row.id);
    return { report: toReportDto(row, now), lastRun: last ? toRunDto(last) : null };
  });
}

export async function getReport(siteId: string, reportId: string): Promise<SeoReportDto> {
  return toReportDto(await findOwnedReport(siteId, reportId));
}

export async function createReport(siteId: string, input: ReportCreate): Promise<SeoReportDto> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true } });
  if (!site) throw new HttpError(404, "Site introuvable.");
  const count = await prisma.seoReport.count({ where: { siteId } });
  if (count >= MAX_REPORTS_PER_SITE) throw new HttpError(409, `Vous avez atteint la limite de ${MAX_REPORTS_PER_SITE} rapports par site.`);
  const values = resolveReportCreate(input);
  await assertSenderAccount(values.senderAccountId);
  const row = await prisma.seoReport.create({
    data: {
      siteId,
      name: values.name,
      template: values.template,
      blocks: JSON.stringify(values.blocks),
      schedule: values.schedule,
      recipients: JSON.stringify(values.recipients),
      senderAccountId: values.senderAccountId,
      autoSend: values.autoSend,
      periodPreset: values.periodPreset,
    },
  });
  return toReportDto(row);
}

/** Mise à jour partielle : seuls les champs fournis changent (changer le rythme seul ne touche pas à la période conseillée). */
export async function updateReport(siteId: string, reportId: string, input: ReportUpdate): Promise<SeoReportDto> {
  await findOwnedReport(siteId, reportId);
  if (input.senderAccountId !== undefined) await assertSenderAccount(input.senderAccountId);
  const row = await prisma.seoReport.update({
    where: { id: reportId },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.blocks !== undefined ? { blocks: JSON.stringify(input.blocks) } : {}),
      ...(input.schedule !== undefined ? { schedule: input.schedule } : {}),
      ...(input.recipients !== undefined ? { recipients: JSON.stringify(input.recipients) } : {}),
      ...(input.senderAccountId !== undefined ? { senderAccountId: input.senderAccountId } : {}),
      ...(input.autoSend !== undefined ? { autoSend: input.autoSend } : {}),
      ...(input.periodPreset !== undefined ? { periodPreset: input.periodPreset } : {}),
    },
  });
  return toReportDto(row);
}

/** Supprime les fichiers PDF des rapports produits (l'échec d'un fichier est ignoré), puis le rapport et, en cascade, ses rapports produits. */
export async function deleteReport(siteId: string, reportId: string): Promise<void> {
  await findOwnedReport(siteId, reportId);
  const runs = await prisma.seoReportRun.findMany({ where: { reportId }, select: { pdfPath: true } });
  for (const run of runs) {
    if (!run.pdfPath) continue;
    try {
      await deleteReportPdf(run.pdfPath);
    } catch {
      // Un fichier absent ou refusé ne doit pas empêcher la suppression du rapport.
    }
  }
  await prisma.seoReport.delete({ where: { id: reportId } });
}

export async function listRuns(siteId: string, reportId: string, opts: { limit?: number } = {}): Promise<SeoReportRunDto[]> {
  await findOwnedReport(siteId, reportId);
  const requested = opts.limit !== undefined && Number.isFinite(opts.limit) ? Math.floor(opts.limit) : DEFAULT_RUNS_LIMIT;
  const take = Math.min(Math.max(requested, 1), MAX_RUNS_LIMIT);
  const rows = await prisma.seoReportRun.findMany({
    where: { reportId, siteId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take,
  });
  return rows.map(toRunDto);
}

/** Ligne complète d'un rapport produit (avec le chemin du PDF) : réservé au serveur. 404 si elle n'est pas de CE rapport et de CE site. */
export async function findOwnedRun(siteId: string, reportId: string, runId: string): Promise<SeoReportRun> {
  const row = await prisma.seoReportRun.findFirst({ where: { id: runId, reportId, siteId } });
  if (!row) throw new HttpError(404, RUN_NOT_FOUND);
  // Le rapport lui-même doit appartenir au site (SeoReportRun.siteId n'est pas contraint par la base).
  const report = await prisma.seoReport.findFirst({ where: { id: reportId, siteId }, select: { id: true } });
  if (!report) throw notFound("Rapport");
  return row;
}

export async function getRun(siteId: string, reportId: string, runId: string): Promise<SeoReportRunDto> {
  return toRunDto(await findOwnedRun(siteId, reportId, runId));
}

export async function updateRunSummary(siteId: string, reportId: string, runId: string, summary: string): Promise<SeoReportRunDto> {
  const run = await findOwnedRun(siteId, reportId, runId);
  if (run.status === "SENT") throw new HttpError(409, "Ce rapport a déjà été envoyé : son résumé n'est plus modifiable.");
  const row = await prisma.seoReportRun.update({ where: { id: run.id }, data: { summary, summaryEditedAt: new Date() } });
  return toRunDto(row);
}
