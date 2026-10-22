/**
 * Production d'un rapport : aperçu, rapport produit à la demande, traitement d'un rapport planifié, envoi manuel, lecture du PDF.
 *
 * Les journaux ne contiennent ni le HTML du rapport ni une adresse e-mail. Le chemin du fichier PDF ne sort jamais de ce module.
 */
import { randomBytes } from "node:crypto";
import type { SeoReport, SeoReportRun } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { HttpError, notFound } from "@/lib/http";
import { getBranding } from "./branding";
import { resolveReportBlocks } from "./data/resolve";
import type { ResolvedBlock } from "./data/types";
import { deliverRun, reportPdfFilename } from "./deliver";
import { toReportDto, toRunDto } from "./dto";
import { PDF_CHROMIUM_MISSING_MESSAGE, PDF_FAILED_MESSAGE, ReportPdfError, renderPdf } from "./pdf/launcher";
import { deleteReportPdf, readReportPdf, reportPdfPath, writeReportPdf } from "./pdf/store";
import { renderReportHtml } from "./render/html";
import { findOwnedRun } from "./service";
import { SEND_LOCK_TTL_MS, manualRunKey, nextFailure } from "./run-state";
import { generateReportSummary } from "./summary";
import { periodFor, type ReportPeriod, type SeoReportDto, type SeoReportRunDto } from "./types";

/** Résultat du traitement d'un rapport produit par le tick. */
export type RunOutcome = "sent" | "ready" | "retry" | "failed" | "skipped";

export const REPORT_NOT_FOUND_MESSAGE = "Rapport introuvable.";
export const NO_PDF_MESSAGE = "Ce rapport n'a pas de PDF.";
export const ALREADY_SENT_MESSAGE = "Ce rapport a déjà été envoyé.";
export const SEND_IN_PROGRESS_MESSAGE = "Un envoi de ce rapport est déjà en cours.";
export const MISSING_SENDER_MESSAGE = "Choisissez un compte expéditeur et au moins un destinataire dans les réglages du rapport.";
const SEND_FAILED_MESSAGE = "L'e-mail n'a pas pu être envoyé.";

type SiteInfo = { id: string; name: string; domain: string };
type RunWithReport = SeoReportRun & { report: SeoReport };

/** Rapport produit de ce rapport ET de ce site (contrôle de `findOwnedRun`), avec son rapport. */
async function loadOwnedRun(siteId: string, reportId: string, runId: string): Promise<RunWithReport> {
  const run = await findOwnedRun(siteId, reportId, runId);
  const report = await prisma.seoReport.findFirst({ where: { id: reportId, siteId } });
  if (!report) throw notFound("Rapport");
  return { ...run, report };
}
type Summarize = (blocks: ResolvedBlock[]) => Promise<{ summary: string | null; note: string | null }>;

// ───────────── Lectures avec contrôle de propriété ─────────────

async function loadSite(siteId: string): Promise<SiteInfo> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, name: true, domain: true } });
  if (!site) throw notFound("Site");
  return site;
}

async function loadReportAndSite(siteId: string, reportId: string): Promise<{ report: SeoReportDto; site: SiteInfo }> {
  const row = await prisma.seoReport.findFirst({ where: { id: reportId, siteId } });
  if (!row) throw new HttpError(404, REPORT_NOT_FOUND_MESSAGE);
  return { report: toReportDto(row), site: await loadSite(siteId) };
}

// ───────────── Assemblage du document ─────────────

interface BuiltDocument {
  html: string;
  summary: string | null;
  summaryNote: string | null;
}

/**
 * Assemblage commun : résolution des blocs, résumé (selon `summarize`), identité visuelle, HTML.
 * Sans `summarize`, le document n'a ni résumé ni mention.
 */
async function buildDocument(opts: {
  report: SeoReportDto;
  site: SiteInfo;
  period: ReportPeriod;
  now: Date;
  preview?: boolean;
  summarize?: Summarize;
}): Promise<BuiltDocument> {
  const { report, site, period, now } = opts;
  const blocks = await resolveReportBlocks(report.blocks, { siteId: site.id, period, now });
  const { summary, note } = opts.summarize ? await opts.summarize(blocks) : { summary: null, note: null };
  const branding = await getBranding();
  const html = renderReportHtml({
    reportName: report.name,
    siteName: site.name,
    siteDomain: site.domain,
    period,
    generatedAt: now,
    branding: { name: branding.dto.name, primaryColor: branding.dto.primaryColor, accentColor: branding.dto.accentColor, logo: branding.logo },
    summary,
    summaryNote: note,
    blocks,
    preview: opts.preview,
  });
  return { html, summary, summaryNote: note };
}

/** Résumé déjà connu : conservé tel quel, jamais réécrit par l'IA. */
const keepSummary =
  (summary: string | null): Summarize =>
  async () => ({ summary, note: null });

function pdfErrorToHttp(error: unknown): HttpError {
  if (error instanceof ReportPdfError && error.message === PDF_CHROMIUM_MISSING_MESSAGE) return new HttpError(503, PDF_CHROMIUM_MISSING_MESSAGE);
  if (!(error instanceof ReportPdfError)) console.error("[rapports] production du PDF impossible :", error instanceof Error ? error.message : "erreur inconnue");
  return new HttpError(502, PDF_FAILED_MESSAGE);
}

const pdfFailureMessage = (error: unknown): string => (error instanceof ReportPdfError ? error.message : PDF_FAILED_MESSAGE);
const sendFailureMessage = (error: unknown): string => (error instanceof Error && error.message ? error.message : SEND_FAILED_MESSAGE);

// ───────────── Aperçu ─────────────

/** HTML imprimable d'un rapport pour une période (par défaut celle du modèle de période), sans résumé IA ni coût. */
export async function previewReportHtml(siteId: string, reportId: string, period?: ReportPeriod, now: Date = new Date()): Promise<string> {
  const { report, site } = await loadReportAndSite(siteId, reportId);
  const doc = await buildDocument({ report, site, period: period ?? periodFor(report.periodPreset, now), now, preview: true });
  return doc.html;
}

// ───────────── Production à la demande ─────────────

/** Produit un rapport à la demande (clé « manuelle ») : résumé IA, PDF, statut READY. */
export async function produceReportRun(siteId: string, reportId: string, opts: { period?: ReportPeriod; now?: Date } = {}): Promise<SeoReportRunDto> {
  const now = opts.now ?? new Date();
  const { report, site } = await loadReportAndSite(siteId, reportId);
  const period = opts.period ?? periodFor(report.periodPreset, now);
  const run = await prisma.seoReportRun.create({
    data: {
      reportId,
      siteId,
      periodStart: period.start,
      periodEnd: period.end,
      status: "DRAFT",
      dedupKey: manualRunKey(reportId, period, randomBytes(6).toString("hex")),
    },
  });
  try {
    const doc = await buildDocument({ report, site, period, now, summarize: (blocks) => generateReportSummary({ siteId, period, blocks }) });
    const pdf = await renderPdf(doc.html);
    const stored = await writeReportPdf(siteId, run.id, pdf);
    const updated = await prisma.seoReportRun.update({
      where: { id: run.id },
      data: { status: "READY", summary: doc.summary, pdfPath: stored.path, pdfBytes: stored.bytes, error: null },
    });
    return toRunDto(updated);
  } catch (error) {
    // Pas de rapport fantôme : le rapport créé est supprimé, avec son éventuel fichier.
    await prisma.seoReportRun.delete({ where: { id: run.id } }).catch(() => undefined);
    await deleteReportPdf(reportPdfPath(siteId, run.id)).catch(() => undefined);
    throw pdfErrorToHttp(error);
  }
}

// ───────────── Traitement par le tick ─────────────

/** Fait avancer un rapport produit : PDF puis, si `deliver`, envoi. Ne lève jamais : les échecs sont enregistrés (3 essais). */
export async function processRun(runId: string, opts: { now?: Date; deliver?: boolean } = {}): Promise<RunOutcome> {
  try {
    return await processRunUnsafe(runId, opts);
  } catch (error) {
    console.error("[rapports] traitement d'un rapport impossible :", error instanceof Error ? error.message : "erreur inconnue");
    return "retry";
  }
}

/** Enregistre un échec : le statut reste celui de l'étape précédente, sauf au troisième échec (FAILED). */
async function recordFailure(run: SeoReportRun, message: string, now: Date): Promise<"retry" | "failed"> {
  const next = nextFailure(run.error, message, now);
  await prisma.seoReportRun.update({ where: { id: run.id }, data: { error: next.error, ...(next.status === "failed" ? { status: "FAILED" } : {}) } });
  return next.status;
}

// ───────────── Réservation de l'envoi ─────────────
//
// Le worker (tick) et le serveur web (envoi manuel) sont deux processus : aucun verrou en mémoire ne les protège. L'envoi est donc
// réservé en base, de façon atomique, AVANT d'écrire à qui que ce soit : `sentAt` sert de marqueur de réservation tant que le statut
// n'est pas SENT (les DTO ne l'exposent qu'une fois le statut SENT). Une réservation de plus de SEND_LOCK_TTL_MS est considérée
// comme abandonnée (plantage entre la réservation et la fin de l'envoi) et peut être reprise : au pire un envoi est refait, jamais
// deux en même temps.

/** Réserve l'envoi du rapport produit. Vrai si CE passage l'a obtenu. */
async function reserveSend(runId: string, now: Date): Promise<boolean> {
  const expired = new Date(now.getTime() - SEND_LOCK_TTL_MS);
  const res = await prisma.seoReportRun.updateMany({
    where: { id: runId, status: { not: "SENT" }, OR: [{ sentAt: null }, { sentAt: { lt: expired } }] },
    data: { sentAt: now },
  });
  return res.count === 1;
}

/** Rend la réservation (envoi échoué), seulement si c'est bien la nôtre. */
async function releaseSend(runId: string, now: Date): Promise<void> {
  await prisma.seoReportRun.updateMany({ where: { id: runId, status: { not: "SENT" }, sentAt: now }, data: { sentAt: null } });
}

/** Passe le rapport en SENT, sauf s'il l'est déjà. */
async function markSent(runId: string, now: Date): Promise<SeoReportRun> {
  await prisma.seoReportRun.updateMany({ where: { id: runId, status: { not: "SENT" } }, data: { status: "SENT", sentAt: now, error: null } });
  return prisma.seoReportRun.findUniqueOrThrow({ where: { id: runId } });
}

async function processRunUnsafe(runId: string, opts: { now?: Date; deliver?: boolean }): Promise<RunOutcome> {
  const now = opts.now ?? new Date();
  const found = await prisma.seoReportRun.findUnique({ where: { id: runId }, include: { report: true } });
  if (!found) return "skipped";
  if (found.status === "SENT" || found.status === "FAILED") return "skipped";
  const site = await prisma.site.findUnique({ where: { id: found.siteId }, select: { id: true, name: true, domain: true } });
  if (!site) return "skipped";
  let run: RunWithReport = found;
  const report = toReportDto(run.report, now);
  const period: ReportPeriod = { start: run.periodStart, end: run.periodEnd };

  // Étape 1 : le PDF, s'il manque (chemin absent ou fichier disparu).
  let pdf: Buffer | null = run.pdfPath ? await readReportPdf(run.pdfPath).catch(() => null) : null;
  let summaryNote: string | null = null;
  if (!pdf) {
    try {
      const existingSummary = run.summary;
      let generated: string | null = null;
      const doc = await buildDocument({
        report,
        site,
        period,
        now,
        summarize: async (blocks) => {
          if (existingSummary !== null) return { summary: existingSummary, note: null };
          const result = await generateReportSummary({ siteId: site.id, period, blocks });
          generated = result.summary;
          return result;
        },
      });
      summaryNote = doc.summaryNote;
      const built = await renderPdf(doc.html);
      const stored = await writeReportPdf(site.id, run.id, built);
      run = await prisma.seoReportRun.update({
        where: { id: run.id },
        data: { status: "READY", pdfPath: stored.path, pdfBytes: stored.bytes, error: null, ...(generated !== null ? { summary: generated } : {}) },
        include: { report: true },
      });
      pdf = built;
    } catch (error) {
      return recordFailure(run, pdfFailureMessage(error), now);
    }
  }

  // Un PDF existe déjà mais le rapport est resté en brouillon (PDF refait à la main après un premier essai raté) : il est prêt.
  if (run.status === "DRAFT") {
    run = await prisma.seoReportRun.update({ where: { id: run.id }, data: { status: "READY", error: null }, include: { report: true } });
  }

  // Étape 2 : l'envoi, si demandé et possible. Sans compte ou sans destinataire, le rapport reste prêt.
  const canSend = Boolean(opts.deliver) && run.status === "READY" && report.senderAccountId !== null && report.recipients.length > 0;
  if (!canSend) return "ready";
  // Un autre passage (ou un envoi manuel) a déjà réservé l'envoi : rien à faire ici.
  if (!(await reserveSend(run.id, now))) return "skipped";
  try {
    await deliverRun(run, report, site, pdf, { summaryNote });
  } catch (error) {
    await releaseSend(run.id, now);
    return recordFailure(run, sendFailureMessage(error), now);
  }
  await markSent(run.id, now);
  return "sent";
}

// ───────────── Envoi manuel ─────────────

/** Écrit un nouveau PDF avec le résumé courant ; ne touche ni au statut ni à l'erreur. */
async function rebuildPdf(run: RunWithReport, site: SiteInfo, now: Date): Promise<{ pdf: Buffer; path: string; bytes: number }> {
  const doc = await buildDocument({
    report: toReportDto(run.report, now),
    site,
    period: { start: run.periodStart, end: run.periodEnd },
    now,
    summarize: keepSummary(run.summary),
  });
  const pdf = await renderPdf(doc.html);
  const stored = await writeReportPdf(run.siteId, run.id, pdf);
  return { pdf, path: stored.path, bytes: stored.bytes };
}

/** Envoi manuel : régénère le PDF avec le résumé courant puis envoie. */
export async function sendReportRun(siteId: string, reportId: string, runId: string, now: Date = new Date()): Promise<SeoReportRunDto> {
  const run = await loadOwnedRun(siteId, reportId, runId);
  if (run.status === "SENT") throw new HttpError(409, ALREADY_SENT_MESSAGE);
  const report = toReportDto(run.report, now);
  if (!report.senderAccountId || report.recipients.length === 0) throw new HttpError(400, MISSING_SENDER_MESSAGE);
  const site = await loadSite(siteId);

  // Réservation atomique avant toute chose : deux envois manuels simultanés, ou un envoi manuel et le tick, n'en font qu'un.
  if (!(await reserveSend(run.id, now))) {
    const current = await prisma.seoReportRun.findUnique({ where: { id: run.id }, select: { status: true } });
    throw new HttpError(409, current?.status === "SENT" ? ALREADY_SENT_MESSAGE : SEND_IN_PROGRESS_MESSAGE);
  }

  let rebuilt: { pdf: Buffer; path: string; bytes: number };
  try {
    rebuilt = await rebuildPdf(run, site, now);
  } catch (error) {
    await releaseSend(run.id, now);
    throw pdfErrorToHttp(error);
  }
  // Un rapport en échec définitif (FAILED) le reste tant que l'envoi manuel n'a pas abouti : le tick ne le reprend pas, et ses essais
  // ne repartent pas de zéro. Les autres passent à « prêt » avec le nouveau PDF.
  await prisma.seoReportRun.update({
    where: { id: run.id },
    data: { pdfPath: rebuilt.path, pdfBytes: rebuilt.bytes, ...(run.status === "FAILED" ? {} : { status: "READY" }) },
  });
  try {
    await deliverRun(run, report, site, rebuilt.pdf);
  } catch (error) {
    await releaseSend(run.id, now);
    const message = sendFailureMessage(error);
    // Un envoi manuel ne passe jamais en échec définitif : l'utilisateur voit l'erreur et peut réessayer.
    await prisma.seoReportRun.update({ where: { id: run.id }, data: { error: message } });
    throw new HttpError(502, message);
  }
  return toRunDto(await markSent(run.id, now));
}

// ───────────── PDF ─────────────

/** Régénère le PDF d'un rapport produit (après modification du résumé). Meilleur effort : ne lève jamais. */
export async function regenerateRunPdf(siteId: string, reportId: string, runId: string): Promise<void> {
  try {
    const run = await loadOwnedRun(siteId, reportId, runId);
    const rebuilt = await rebuildPdf(run, await loadSite(siteId), new Date());
    await prisma.seoReportRun.update({ where: { id: run.id }, data: { pdfPath: rebuilt.path, pdfBytes: rebuilt.bytes } });
  } catch (error) {
    console.error("[rapports] régénération du PDF impossible :", error instanceof Error ? error.message : "erreur inconnue");
  }
}

/** Contenu du PDF d'un rapport produit, 404 s'il n'existe pas ou n'appartient pas au site. */
export async function readRunPdf(siteId: string, reportId: string, runId: string): Promise<{ data: Buffer; filename: string }> {
  const run = await loadOwnedRun(siteId, reportId, runId);
  const data = run.pdfPath ? await readReportPdf(run.pdfPath).catch(() => null) : null;
  if (!data) throw new HttpError(404, NO_PDF_MESSAGE);
  return { data, filename: reportPdfFilename(run.report.name, { start: run.periodStart, end: run.periodEnd }) };
}
