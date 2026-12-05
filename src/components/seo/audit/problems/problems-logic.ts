/**
 * Logique pure de l'écran « Problèmes » : lecture des paramètres d'adresse, filtres, compteurs, détail d'un contrôle.
 * Aucune dépendance React ni base de données (testée à part : problems-logic.test.ts).
 */
import {
  AUDIT_REPORT_IDS,
  AUDIT_REPORT_LABELS,
  AUDIT_SEVERITIES,
  AUDIT_SEVERITY_LABELS,
  type AuditReportId,
  type AuditSeverity,
} from "@/lib/seo/audit/types";
import { filterIssues, type IssuesSortMode } from "../issues-logic";
import type { IssueRowView, SeverityCountsView } from "../types";
import type { CheckView } from "./check-settings-logic";
import type { CustomCheckView } from "./custom-checks-logic";

/** `sort` : tri choisi dans l'adresse (`?tri=impact|gravite`) ; null : tri par défaut de l'écran. */
export type ProblemsSearch = { report: AuditReportId | null; severity: AuditSeverity | null; checkId: string | null; sort: IssuesSortMode | null };
export type RawSearch = Record<string, string | string[] | undefined>;

/** Totaux d'occurrences de l'audit (IssueTotals de score-issues.ts). */
export type ProblemsTotals = { checks: number; occurrences: number; error: number; warning: number; notice: number };

/** Fenêtre Search Console de l'impact (IssuesImpact de score-issues.ts) ; `hasGscData` faux : pas de colonnes ni de tri par impact. */
export type ProblemsImpact = {
  hasGscData: boolean;
  windowStart: string | null;
  windowEnd: string | null;
  /** Dernier jour Search Console (AAAA-MM-JJ) quand les données sont trop anciennes pour l'audit ; facultatif (absent : rien à signaler). */
  staleLastDay?: string | null;
};

/** Données de l'écran, sérialisables (aucune date, aucune fonction). */
export type ProblemsScreenData = {
  siteId: string;
  auditId: string;
  recalculating: boolean;
  linksTruncated: boolean;
  issues: IssueRowView[];
  /** Impact Search Console : fenêtre et présence de données. */
  impact: ProblemsImpact;
  /** Tri par défaut choisi par le serveur (« impact » seulement si le site a des données Search Console). */
  sort: IssuesSortMode;
  totals: ProblemsTotals;
  /** Compteurs de l'audit précédent (même lecture que la Vue d'ensemble) ; null sans audit précédent. */
  previousCounts: { error: number; warning: number; notice: number } | null;
  checks: CheckView[];
  customChecks: CustomCheckView[];
};

/** Résultat du chargeur serveur. */
export type ProblemsLoad =
  | { kind: "ready"; data: ProblemsScreenData }
  | { kind: "no-audit" }
  | { kind: "purged" }
  | { kind: "unavailable"; message: string }
  | { kind: "not-found" }
  | { kind: "failed" };

export const LINKS_TRUNCATED_NOTE =
  "Le robot a plafonné le nombre de liens lus sur certaines pages. Les contrôles de liens (liens cassés, pages orphelines, liens entrants) sont donc à lire avec prudence : certains liens ont pu ne pas être vus.";
export const OCCURRENCES_NOTE = "Les compteurs comptent les occurrences : une même page peut être touchée plusieurs fois par un contrôle.";
export const MSG_LOAD_FAILED = "Les problèmes n'ont pas pu être lus pour le moment. Réessayez dans un instant.";

const CHECK_ID_PATTERN = /^[A-Za-z0-9:._-]{1,120}$/;

function first(v: string | string[] | undefined): string | null {
  const s = Array.isArray(v) ? v[0] : v;
  return typeof s === "string" && s.trim() ? s.trim() : null;
}

/** Lit `?rapport=&niveau=&controle=&tri=` ; toute valeur invalide est ignorée (jamais d'erreur). */
export function parseProblemsSearch(raw: RawSearch): ProblemsSearch {
  const report = first(raw.rapport);
  const severity = first(raw.niveau)?.toUpperCase() ?? null;
  const checkId = first(raw.controle);
  const sort = first(raw.tri)?.toLowerCase();
  return {
    report: report && (AUDIT_REPORT_IDS as readonly string[]).includes(report) ? (report as AuditReportId) : null,
    severity: severity && (AUDIT_SEVERITIES as readonly string[]).includes(severity) ? (severity as AuditSeverity) : null,
    checkId: checkId && CHECK_ID_PATTERN.test(checkId) ? checkId : null,
    sort: sort === "impact" ? "impact" : sort === "gravite" ? "severity" : null,
  };
}

/** Tri réellement appliqué : l'impact demande des données Search Console ; sinon la gravité, quoi que dise l'adresse. */
export function effectiveSort(data: Pick<ProblemsScreenData, "impact" | "sort">, search: Pick<ProblemsSearch, "sort">): IssuesSortMode {
  if (!data.impact?.hasGscData) return "severity";
  return search.sort ?? data.sort ?? "impact";
}

/** Adresse de l'écran avec ses paramètres (adresse nue sans filtre ni contrôle). */
export function problemsHref(siteId: string, s: Partial<ProblemsSearch> = {}): string {
  const q = new URLSearchParams();
  if (s.report) q.set("rapport", s.report);
  if (s.severity) q.set("niveau", s.severity);
  if (s.checkId) q.set("controle", s.checkId);
  if (s.sort) q.set("tri", s.sort === "impact" ? "impact" : "gravite");
  const qs = q.toString();
  return `/seo/${encodeURIComponent(siteId)}/audit/problemes${qs ? `?${qs}` : ""}`;
}

/** Problèmes à lister selon les filtres de l'adresse. */
export function visibleIssues(issues: readonly IssueRowView[], s: Pick<ProblemsSearch, "report" | "severity">): IssueRowView[] {
  return filterIssues(issues, { report: s.report ?? "all", severity: s.severity ?? "all" });
}

/** Phrase des filtres actifs (« Niveau : Erreur · Rapport : HTTPS »), null sans filtre. */
export function activeFilterText(s: Pick<ProblemsSearch, "report" | "severity">): string | null {
  const parts: string[] = [];
  if (s.severity) parts.push(`Niveau : ${AUDIT_SEVERITY_LABELS[s.severity]}`);
  if (s.report) parts.push(`Rapport : ${AUDIT_REPORT_LABELS[s.report]}`);
  return parts.length ? parts.join(" · ") : null;
}

/** Compteurs d'occurrences par niveau, avec ceux de l'audit précédent (null sans audit précédent : variation « — »). */
export function totalsToCounts(t: ProblemsTotals, previous: ProblemsScreenData["previousCounts"] = null): SeverityCountsView {
  return {
    ERROR: { value: t.error, previous: previous ? previous.error : null },
    WARNING: { value: t.warning, previous: previous ? previous.warning : null },
    NOTICE: { value: t.notice, previous: previous ? previous.notice : null },
  };
}

export type DetailTarget =
  | { kind: "catalog"; check: CheckView; issue: IssueRowView | null }
  | { kind: "custom"; checkId: string; issue: IssueRowView | null }
  | { kind: "unknown"; checkId: string; issue: IssueRowView | null };

/** Détail d'un contrôle : catalogue (avec ou sans problème), contrôle personnalisé, ou inconnu. */
export function resolveDetail(checkId: string, issues: readonly IssueRowView[], checks: readonly CheckView[]): DetailTarget {
  const issue = issues.find((i) => i.checkId === checkId) ?? null;
  const check = checks.find((c) => c.id === checkId);
  if (check) return { kind: "catalog", check, issue };
  if (checkId.startsWith("custom:")) return { kind: "custom", checkId, issue };
  return { kind: "unknown", checkId, issue };
}

/** Phrase d'état d'un contrôle du catalogue sans problème listé. */
export function noIssueText(check: CheckView): string {
  if (check.informational) return "Ce contrôle est informatif : il ne signale pas de problème.";
  if (!check.enabled) return "Ce contrôle est désactivé : il ne signale plus de problème. Réactivez-le pour qu'il soit évalué au prochain calcul.";
  return "Aucun problème détecté pour ce contrôle dans cet audit.";
}
