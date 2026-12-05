/**
 * Assemblage de la vue de la synthèse à partir des lectures serveur (fonction pure : aucune lecture en base ici,
 * seuls des TYPES sont importés des modules de lecture). Appelée par le chargeur de la page.
 */
import type { AuditHistoryEntry, AuditRef } from "@/lib/seo/audit/compare";
import type { IssueSummary, ReportCounts } from "@/lib/seo/audit/score-issues";
import type { PartialAuditNotice } from "../overview/overview-logic";
import { issueToRowView, reportCountsToView } from "../mappers";
import { responseTimeView, speedRows, summaryTopIssues, type SyntheseView } from "./synthese-logic";

export type SyntheseInput = {
  site: { name: string; domain: string };
  audit: AuditRef;
  issues: readonly IssueSummary[];
  reports: readonly ReportCounts[];
  responseTime: readonly { count: number }[];
  /** Historique des audits terminés du site, du plus récent au plus ancien (comme `listAuditHistory`). */
  history: readonly AuditHistoryEntry[];
  speedDevices: Parameters<typeof speedRows>[0];
  linksTruncated: boolean;
  partialAudit: PartialAuditNotice | null;
  now: Date;
};

/** Audit juste avant celui-ci dans l'historique (le plus récent des plus anciens) ; null s'il n'y en a pas. */
export function previousAudit(history: readonly AuditHistoryEntry[], auditId: string): AuditHistoryEntry | null {
  const i = history.findIndex((h) => h.id === auditId);
  return i >= 0 && i + 1 < history.length ? history[i + 1] : null;
}

export function buildSyntheseView(input: SyntheseInput): SyntheseView {
  const { audit } = input;
  const prev = previousAudit(input.history, audit.id);
  const date = audit.finishedAt ?? audit.startedAt ?? input.now;
  return {
    siteName: input.site.name,
    domain: input.site.domain,
    auditDate: date.toISOString(),
    generatedAt: input.now.toISOString(),
    score: audit.healthScore,
    previousScore: prev ? prev.healthScore : null,
    optimizationScore: audit.optimizationScore ?? null,
    previousOptimizationScore: prev ? prev.optimizationScore ?? null : null,
    counts: {
      ERROR: { value: audit.errorCount, previous: prev ? prev.errorCount : null },
      WARNING: { value: audit.warningCount, previous: prev ? prev.warningCount : null },
      NOTICE: { value: audit.noticeCount, previous: prev ? prev.noticeCount : null },
    },
    pagesCrawled: audit.pagesCrawled,
    previousPagesCrawled: prev ? prev.pagesCrawled : null,
    topIssues: summaryTopIssues(input.issues.map(issueToRowView), 10),
    reports: input.reports.map(reportCountsToView),
    responseTime: responseTimeView(input.responseTime),
    speed: speedRows(input.speedDevices),
    linksTruncated: input.linksTruncated,
    partialAudit: input.partialAudit,
  };
}
