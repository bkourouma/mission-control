/**
 * Chargeur serveur de l'écran « Rapports thématiques ». Appelé uniquement par la page serveur : lit directement
 * `src/lib/seo/audit/*` et renvoie des données sérialisables (aucune fonction, aucune Date). Aucun JSX ici.
 */
import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { listChecks } from "@/lib/seo/audit/checks-logic-settings";
import { getAuditIssues, getIssueCountsByReport, loadResponseTimeDistribution, loadSchemaTypeDistribution } from "@/lib/seo/audit/score-issues";
import type { AuditReportId } from "@/lib/seo/audit/types";
import { issueToRowView } from "../mappers";
import type { DistributionView, ReportSummaryView } from "../types";
import {
  buildReportChecks,
  buildReportSummaries,
  depthGroupsToView,
  responseTimeToView,
  schemaTypesToView,
  statusGroupsToView,
  type ReportCheckView,
  type SchemaTypesView,
} from "./reports-logic";

export type ReportDetailView = {
  summary: ReportSummaryView;
  checks: ReportCheckView[];
  distributions: DistributionView[];
  schemaTypes: SchemaTypesView | null;
};

export type ReportsData =
  | { status: "error"; message: string }
  | { status: "none" }
  | { status: "purged" }
  | { status: "ready"; auditId: string; reports: ReportSummaryView[]; recalculating: boolean; linksTruncated: boolean; detail: ReportDetailView | null };

const GENERIC_ERROR = "Les rapports n'ont pas pu être lus pour le moment. Réessayez dans un instant.";

/** Répartitions propres à un rapport ; les autres rapports n'en ont pas. */
async function loadDistributions(auditId: string, report: AuditReportId): Promise<{ distributions: DistributionView[]; schemaTypes: SchemaTypesView | null }> {
  if (report === "performance") {
    return { distributions: [responseTimeToView(await loadResponseTimeDistribution(auditId))], schemaTypes: null };
  }
  if (report === "exploration") {
    // Deux agrégats SQL bornés à l'audit : aucune page n'est chargée en mémoire.
    const [depths, statuses] = await Promise.all([
      prisma.auditPage.groupBy({ by: ["depth"], where: { auditId }, _count: { _all: true } }),
      prisma.auditPage.groupBy({ by: ["statusCode"], where: { auditId }, _count: { _all: true } }),
    ]);
    return {
      distributions: [
        depthGroupsToView(depths.map((g) => ({ value: g.depth, count: g._count._all }))),
        statusGroupsToView(statuses.map((g) => ({ value: g.statusCode, count: g._count._all }))),
      ],
      schemaTypes: null,
    };
  }
  if (report === "balisage") {
    return { distributions: [], schemaTypes: schemaTypesToView(await loadSchemaTypeDistribution(auditId)) };
  }
  return { distributions: [], schemaTypes: null };
}

/** Lit la grille des huit rapports et, si `report` est donné, le détail de ce rapport. Toute erreur devient un résultat « error ». */
export async function loadReportsData(siteId: string, report: AuditReportId | null): Promise<ReportsData> {
  try {
    const counts = await getIssueCountsByReport(siteId);
    if (!counts.audit) {
      // Aucun audit lisible : tous purgés (détails supprimés) ou aucun audit terminé.
      const done = await prisma.siteAudit.findFirst({ where: { siteId, status: "SUCCESS" }, select: { id: true } });
      return done ? { status: "purged" } : { status: "none" };
    }
    const auditId = counts.audit.id;
    const states = await listChecks(siteId);
    const reports = buildReportSummaries(counts.reports, states);

    let detail: ReportDetailView | null = null;
    if (report) {
      const [issues, extra] = await Promise.all([getAuditIssues(siteId, { auditId, report }), loadDistributions(auditId, report)]);
      const summary = reports.find((r) => r.id === report);
      if (summary) {
        const checks = buildReportChecks(report, issues.issues.map(issueToRowView), states);
        detail = { summary, checks, distributions: extra.distributions, schemaTypes: extra.schemaTypes };
      }
    }
    return { status: "ready", auditId, reports, recalculating: counts.recalculating, linksTruncated: counts.linksTruncated, detail };
  } catch (e) {
    // Un 409 ou un 4xx (audit purgé ou non terminé, site introuvable) porte un message français prévu pour l'écran ; le reste reste générique.
    if (e instanceof HttpError && e.status >= 400 && e.status < 500) return { status: "error", message: e.message };
    return { status: "error", message: GENERIC_ERROR };
  }
}
