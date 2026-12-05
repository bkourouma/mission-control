/**
 * Logique pure des listes de problèmes : tri, filtres, textes, résolution d'un contrôle du catalogue.
 * Aucune dépendance React : testée à part (issues-logic.test.ts).
 */
import { OPTIMIZATION_WEIGHTS } from "@/lib/seo/audit/optimization-score";
import { getCheck } from "@/lib/seo/audit/checks-catalog";
import { AUDIT_REPORT_LABELS, AUDIT_SEVERITY_LABELS, type AuditReportId, type AuditSeverity } from "@/lib/seo/audit/types";
import { DASH, formatCount } from "@/components/seo/ui/format";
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

/** Mode de tri de la liste : par impact Search Console ou par gravité (tri par défaut). */
export type IssuesSortMode = "impact" | "severity";

const metric = (v: number | null | undefined): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Compare deux valeurs décroissantes, la valeur absente (null) passant après toute valeur connue. */
function descNullLast(a: number | null, b: number | null): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  return b - a;
}

/** Poids de gravité de l'impact : ceux du score d'optimisation (module sans dépendance, importable côté client). */
const impactWeight = (severity: AuditSeverity): number => OPTIMIZATION_WEIGHTS[severity];

/** Valeur pondérée par la gravité ; null si la mesure est absente. */
const weighted = (value: number | null | undefined, severity: AuditSeverity): number | null => {
  const v = metric(value);
  return v === null ? null : v * impactWeight(severity);
};

/**
 * Tri par impact pondéré : impressions concernées × poids de gravité (Erreur 1, Avertissement 0,3, Remarque 0,05),
 * décroissant, valeur absente en dernier. Repli : clics pondérés de la même façon (absents en dernier).
 * Égalité : gravité (Erreur, Avertissement, Remarque), puis plus de pages, puis libellé. Ne modifie pas l'entrée.
 */
export function sortIssuesByImpact(rows: readonly IssueRowView[]): IssueRowView[] {
  const base = new Map(sortIssues(rows).map((r, i) => [r, i]));
  return [...rows].sort(
    (a, b) =>
      descNullLast(weighted(a.impressions, a.severity), weighted(b.impressions, b.severity)) ||
      descNullLast(weighted(a.clicks, a.severity), weighted(b.clicks, b.severity)) ||
      SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
      b.pages - a.pages ||
      (base.get(a) ?? 0) - (base.get(b) ?? 0),
  );
}

/** Règle du tri par impact, affichée sous le sélecteur de tri quand il est actif. */
const weightPercent = (w: number): string => `${Math.round(w * 100)} %`;
export const IMPACT_SORT_RULE_TEXT =
  `Impact : impressions concernées pondérées par la gravité (une erreur compte pleinement, un avertissement pour ${weightPercent(OPTIMIZATION_WEIGHTS.WARNING)}, une remarque pour ${weightPercent(OPTIMIZATION_WEIGHTS.NOTICE)}).`;

/** Phrase expliquant le tri actif ; null pour le tri par gravité. */
export function sortRuleText(mode: IssuesSortMode): string | null {
  return mode === "impact" ? IMPACT_SORT_RULE_TEXT : null;
}

/** Tri demandé : l'impact n'existe que si le site a des données Search Console. */
export function sortIssuesBy(rows: readonly IssueRowView[], mode: IssuesSortMode): IssueRowView[] {
  return mode === "impact" ? sortIssuesByImpact(rows) : sortIssues(rows);
}

/** Impressions ou clics d'une ligne : « — » si absent (audit ancien, contrôle de site, pas de données). */
export function impactValueText(value: number | null | undefined): string {
  const v = metric(value);
  return v === null ? DASH : formatCount(v);
}

const WINDOW_DATE = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });

/** « 2026-10-12 » devient « 12 octobre 2026 » (lu en UTC) ; adresse invalide : null. */
export function formatWindowDate(iso: string | null | undefined): string | null {
  if (typeof iso !== "string") return null;
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : WINDOW_DATE.format(d);
}

/** « 2026-10-12 » devient « 12/10/2026 » (lu en UTC) ; valeur absente ou invalide : null. */
export function formatNumericDate(iso: string | null | undefined): string | null {
  if (typeof iso !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return null;
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : `${m[3]}/${m[2]}/${m[1]}`;
}

/** Phrase affichée quand les données Search Console sont trop anciennes pour l'audit ; null si rien à signaler. */
export function staleGscText(staleLastDay: string | null | undefined): string | null {
  const date = formatNumericDate(staleLastDay);
  return date ? `Données Search Console trop anciennes (dernier jour : ${date})` : null;
}

/** Phrase de la fenêtre Search Console de l'impact ; null sans donnée Search Console. */
export function impactWindowText(impact: { hasGscData: boolean; windowStart: string | null; windowEnd: string | null } | null | undefined): string | null {
  if (!impact?.hasGscData) return null;
  const start = formatWindowDate(impact.windowStart);
  const end = formatWindowDate(impact.windowEnd);
  return start && end
    ? `Impressions et clics Google des pages concernées, du ${start} au ${end} (Search Console).`
    : "Impressions et clics Google des pages concernées, sur les 28 derniers jours (Search Console).";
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
