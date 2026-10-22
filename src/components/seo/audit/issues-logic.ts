/**
 * Logique pure des listes de problèmes : tri, filtres, textes, résolution d'un contrôle du catalogue.
 * Aucune dépendance React : testée à part (issues-logic.test.ts).
 */
import { getCheck } from "@/lib/seo/audit/checks-catalog";
import { AUDIT_REPORT_LABELS, AUDIT_SEVERITY_LABELS, type AuditReportId, type AuditSeverity } from "@/lib/seo/audit/types";
import { formatCount } from "@/components/seo/ui/format";
import type { IssueRowView } from "./types";

/** Rang d'un niveau pour le tri : Erreur, puis Avertissement, puis Remarque. */
export const SEVERITY_RANK: Record<AuditSeverity, number> = { ERROR: 0, WARNING: 1, NOTICE: 2 };

export type SeverityFilter = AuditSeverity | "all";
export type ReportFilter = AuditReportId | "all";
export type IssueFilters = { severity?: SeverityFilter; report?: ReportFilter };

/** Tri par défaut : niveau (Erreur d'abord), puis plus de pages d'abord, puis libellé (ordre stable). Ne modifie pas l'entrée. */
export function sortIssues(rows: readonly IssueRowView[]): IssueRowView[] {
  return [...rows].sort(
    (a, b) =>
      SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
      b.pages - a.pages ||
      a.label.localeCompare(b.label, "fr") ||
      a.checkId.localeCompare(b.checkId),
  );
}

/** Filtre par niveau et par rapport ; « all » ou absent ne filtre pas. Un contrôle sans rapport n'apparaît que sous « all ». */
export function filterIssues(rows: readonly IssueRowView[], filters: IssueFilters = {}): IssueRowView[] {
  const severity = filters.severity ?? "all";
  const report = filters.report ?? "all";
  return rows.filter((r) => (severity === "all" || r.severity === severity) && (report === "all" || r.report === report));
}

/** Les `limit` premiers problèmes du tri par défaut (limite négative ou invalide : liste vide ; non entière : arrondie vers le bas). */
export function topIssues(rows: readonly IssueRowView[], limit = 10): IssueRowView[] {
  const n = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0;
  return sortIssues(rows).slice(0, n);
}

/** « 1 page », « 1 234 pages » ; un contrôle de site se lit « Site entier ». */
export function pagesText(row: Pick<IssueRowView, "pages" | "scope">): string {
  if (row.scope === "site") return "Site entier";
  return `${formatCount(row.pages)} ${row.pages > 1 ? "pages" : "page"}`;
}

/** Nouveaux problèmes depuis l'audit précédent : « — » sans audit précédent (null), sinon le nombre (« 0 » compris). */
export function newCountText(row: Pick<IssueRowView, "newCount">): string {
  return row.newCount === null || !Number.isFinite(row.newCount) ? "—" : formatCount(row.newCount);
}

/** Libellé de la colonne Rapport d'une ligne : « Personnalisé » pour un contrôle personnalisé sans rapport d'accueil. */
export function rowReportLabel(row: Pick<IssueRowView, "report" | "isCustom">): string {
  return row.report ? AUDIT_REPORT_LABELS[row.report] : row.isCustom ? "Personnalisé" : "—";
}

/** Libellé du rapport d'un problème, « Personnalisé » sans rapport d'accueil. */
export function reportLabelOf(report: AuditReportId | null): string {
  return report ? AUDIT_REPORT_LABELS[report] : "Personnalisé";
}

/** Remplace « {checkId} » dans un modèle d'adresse (modèle sérialisable, utilisable depuis une page serveur). */
export function hrefFromTemplate(template: string, checkId: string): string {
  return template.split("{checkId}").join(encodeURIComponent(checkId));
}

export type ExplainerData =
  | {
      kind: "catalog";
      checkId: string;
      label: string;
      report: AuditReportId;
      reportLabel: string;
      severity: AuditSeverity;
      severityLabel: string;
      scope: "page" | "site";
      explanation: string;
      howToFix: string;
    }
  | { kind: "custom"; checkId: string; label: string }
  | { kind: "unknown"; checkId: string; label: string };

/** Résout un identifiant de contrôle : catalogue, contrôle personnalisé (« custom:… ») ou inconnu. Ne lève jamais. */
export function resolveExplainer(checkId: string): ExplainerData {
  const id = typeof checkId === "string" ? checkId : "";
  const check = getCheck(id);
  if (check) {
    return {
      kind: "catalog",
      checkId: id,
      label: check.label,
      report: check.report,
      reportLabel: AUDIT_REPORT_LABELS[check.report],
      severity: check.defaultSeverity,
      severityLabel: AUDIT_SEVERITY_LABELS[check.defaultSeverity],
      scope: check.scope,
      explanation: check.explanation,
      howToFix: check.howToFix,
    };
  }
  if (id.startsWith("custom:")) return { kind: "custom", checkId: id, label: "Contrôle personnalisé" };
  return { kind: "unknown", checkId: id, label: "Contrôle inconnu" };
}
