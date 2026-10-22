/**
 * Envoi d'un rapport produit par e-mail : composition du message (fonctions pures) et remise au compte expéditeur.
 * Le PDF est joint au message ; aucun secret ni chemin de fichier n'apparaît dans le texte ni dans les erreurs.
 */
import { sendFromAccount } from "@/lib/email/send";
import { formatPeriodFr } from "./render/format";
import { SUMMARY_UNAVAILABLE_NOTE } from "./summary";
import type { ReportPeriod, SeoReportDto } from "./types";

export const EMAIL_SEND_FAILED_MESSAGE = "L'e-mail n'a pas pu être envoyé.";

/** Nom du fichier joint : `rapport-<nom>-<début>_<fin>.pdf` (nom sans accents, en minuscules, séparé par des tirets, 60 caractères au plus). */
export function reportPdfFilename(reportName: string, period: ReportPeriod): string {
  const slug = reportName
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return `rapport-${slug || "sans-nom"}-${period.start}_${period.end}.pdf`;
}

/** Objet et corps (texte brut, vouvoiement) de l'e-mail qui accompagne le PDF. */
export function buildReportEmail(input: {
  reportName: string;
  siteName: string;
  period: ReportPeriod;
  summary: string | null;
  summaryNote: string | null;
  link: string | null;
  filename: string;
}): { subject: string; text: string } {
  const period = formatPeriodFr(input.period);
  const subject = `Rapport SEO — ${input.reportName} — ${input.siteName} (${period})`;
  const lines: string[] = [
    "Bonjour,",
    "",
    `Veuillez trouver le rapport « ${input.reportName} » du site ${input.siteName} pour la période ${period}.`,
    "",
  ];
  const summary = input.summary?.trim();
  if (summary) {
    lines.push("Résumé :", summary, "");
  } else {
    lines.push(input.summaryNote?.trim() || SUMMARY_UNAVAILABLE_NOTE, "");
  }
  lines.push(`Le rapport est joint à ce message en PDF (${input.filename}).`);
  if (input.link) lines.push("", `Vous pouvez aussi le consulter dans Mission Control : ${input.link}`);
  lines.push("", "Cordialement,", "Mission Control", "");
  return { subject, text: lines.join("\n") };
}

/** Lien vers le rapport dans l'application, ou null si `APP_URL` n'est pas défini. */
export function reportLink(siteId: string, reportId: string): string | null {
  const base = process.env.APP_URL?.trim().replace(/\/+$/, "");
  return base ? `${base}/seo/${siteId}/rapports/${reportId}` : null;
}

/**
 * Envoie le PDF à tous les destinataires (champ « À ») depuis le compte expéditeur du rapport.
 * Lève une erreur au message français, sans secret, si l'envoi échoue.
 */
export async function deliverRun(
  run: { periodStart: string; periodEnd: string; summary: string | null },
  report: Pick<SeoReportDto, "id" | "name" | "senderAccountId" | "recipients">,
  site: { id: string; name: string },
  pdf: Buffer,
  deps: { send?: typeof sendFromAccount; summaryNote?: string | null } = {},
): Promise<void> {
  if (!report.senderAccountId || report.recipients.length === 0) {
    throw new Error("Aucun compte expéditeur ou aucun destinataire pour ce rapport.");
  }
  const period: ReportPeriod = { start: run.periodStart, end: run.periodEnd };
  const filename = reportPdfFilename(report.name, period);
  const { subject, text } = buildReportEmail({
    reportName: report.name,
    siteName: site.name,
    period,
    summary: run.summary,
    summaryNote: deps.summaryNote ?? null,
    link: reportLink(site.id, report.id),
    filename,
  });
  const send = deps.send ?? sendFromAccount;
  try {
    await send({
      accountId: report.senderAccountId,
      to: report.recipients,
      subject,
      text,
      attachments: [{ filename, content: pdf, contentType: "application/pdf" }],
    });
  } catch (error) {
    const message = error instanceof Error ? error.message.replace(/\s+/g, " ").trim() : "";
    // Les messages d'envoi du projet sont déjà en français et sans secret ; tout le reste est remplacé.
    const usable = error instanceof Error && error.name === "HttpError" && message !== "";
    console.error("[rapports] envoi du rapport impossible :", usable ? message : "erreur inconnue");
    throw new Error(usable ? message : EMAIL_SEND_FAILED_MESSAGE);
  }
}
