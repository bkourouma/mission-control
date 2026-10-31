/**
 * État des lieux hebdomadaire d'un site : chiffres, rendu Markdown et dépôt du rapport dans le dépôt du site. Rempli par la génération des états des lieux.
 */
import { NonImplemente } from "./erreurs";
import { neutralOutcome } from "./neutre";
import { STATUS_REPORT_FILE_SUFFIX, type StatusReportData, type StepContext, type StepOutcome } from "./types";

export async function generateStatusReport(siteId: string, now?: Date): Promise<StatusReportData> {
  void siteId;
  void now;
  throw new NonImplemente("generateStatusReport");
}

export function renderStatusReportMarkdown(data: StatusReportData): string {
  void data;
  throw new NonImplemente("renderStatusReportMarkdown");
}

/** Nom du fichier du rapport : `AAAA-MM-JJ-etat-des-lieux.md` (jour UTC). */
export function statusReportFileName(date: Date): string {
  return `${date.toISOString().slice(0, 10)}-${STATUS_REPORT_FILE_SUFFIX}.md`;
}

export async function runWeeklyStatusReports(ctx: StepContext): Promise<StepOutcome> {
  void ctx;
  return neutralOutcome();
}
