/**
 * Conversions des lectures serveur de l'audit (src/lib/seo/audit/*) vers les types des composants (types.ts).
 * Fonctions pures, sans accès à la base : les pages serveur lisent, ces fonctions mettent en forme (dates en texte ISO).
 * Importer ici seulement des TYPES de score-issues.ts et compare.ts (leurs modules chargent Prisma).
 */
import { AUDIT_REPORTS } from "@/lib/seo/audit/checks-catalog";
import type { AuditHistoryEntry, AuditRef, ScorePoint } from "@/lib/seo/audit/compare";
import type { IssueSummary, ReportCounts } from "@/lib/seo/audit/score-issues";
import type { AuditChoiceView, IssueRowView, ReportSummaryView, ScorePointView } from "./types";

const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

/** Problème (lecture du moteur) → ligne de liste. */
export function issueToRowView(i: IssueSummary): IssueRowView {
  return {
    checkId: i.checkId,
    label: i.isCustom && i.name ? i.name : i.label,
    severity: i.severity,
    report: i.report,
    pages: i.pageCount,
    occurrences: i.count,
    newCount: i.newCount,
    scope: i.scope,
    isCustom: i.isCustom,
    impressions: i.impressions ?? null,
    clicks: i.clicks ?? null,
    sampleIssueId: i.sampleIssueId ?? null,
  };
}

/** Compteurs d'un rapport (lecture du moteur) → carte de rapport thématique (libellé et description du catalogue). */
export function reportCountsToView(r: ReportCounts): ReportSummaryView {
  const def = AUDIT_REPORTS.find((x) => x.id === r.report);
  return {
    id: r.report,
    label: def?.label ?? r.label,
    description: def?.description ?? "",
    errors: r.error,
    warnings: r.warning,
    notices: r.notice,
    checksCount: r.checks,
  };
}

/** Entrée de l'historique → audit sélectionnable (un audit de l'historique est terminé : SUCCESS). */
export function historyEntryToChoice(e: AuditHistoryEntry): AuditChoiceView {
  return {
    id: e.id,
    date: iso(e.finishedAt) ?? iso(e.startedAt) ?? new Date(0).toISOString(),
    status: "SUCCESS",
    trigger: e.trigger === "SCHEDULED" || e.trigger === "MANUAL" ? e.trigger : null,
    score: e.healthScore,
    optimizationScore: e.optimizationScore ?? null,
    errors: e.errorCount,
    warnings: e.warningCount,
    notices: e.noticeCount,
    pagesCrawled: e.pagesCrawled,
    detailsPurged: e.detailsPurged,
  };
}

/** Référence d'audit d'une comparaison → audit affiché (origine inconnue, jamais purgé : la comparaison l'exige). */
export function auditRefToChoice(r: AuditRef): AuditChoiceView {
  return {
    id: r.id,
    date: iso(r.finishedAt) ?? iso(r.startedAt) ?? new Date(0).toISOString(),
    status: "SUCCESS",
    trigger: null,
    score: r.healthScore,
    optimizationScore: r.optimizationScore ?? null,
    errors: r.errorCount,
    warnings: r.warningCount,
    notices: r.noticeCount,
    pagesCrawled: r.pagesCrawled,
    detailsPurged: false,
  };
}

/** Point de la courbe d'évolution (moteur) → point de la courbe affichée. */
export function scorePointToView(p: ScorePoint): ScorePointView {
  return { auditId: p.auditId, date: p.date, score: p.healthScore, optimizationScore: p.optimizationScore ?? null, errors: p.errorCount, warnings: p.warningCount, notices: p.noticeCount };
}

/** Occurrences par niveau d'une liste de problèmes (totaux de `AuditIssuesResult.totals` sinon). */
export function sumBySeverity(rows: readonly IssueRowView[]): { ERROR: number; WARNING: number; NOTICE: number } {
  const t = { ERROR: 0, WARNING: 0, NOTICE: 0 };
  for (const r of rows) t[r.severity] += r.occurrences;
  return t;
}
