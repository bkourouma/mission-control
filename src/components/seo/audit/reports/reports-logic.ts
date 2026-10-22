/**
 * Logique pure de l'écran « Rapports thématiques » : lecture de `?rapport`, regroupement des contrôles d'un rapport
 * (problème, sain ou désactivé), résumés des huit cartes, répartitions. Aucune dépendance React ni base de données.
 */
import { AUDIT_REPORTS, checksByReport, getCheck, isAuditReportId } from "@/lib/seo/audit/checks-catalog";
import type { AuditReportId, AuditSeverity } from "@/lib/seo/audit/types";
import { SEVERITY_RANK } from "../issues-logic";
import { DEPTH_BUCKETS, STATUS_BUCKETS } from "../distributions-logic";
import type { DistributionView, IssueRowView, ReportSummaryView } from "../types";

/** Texte exact affiché quand le robot a plafonné les liens de certaines pages. */
export const LINKS_TRUNCATED_TEXT = "Le robot n'a conservé qu'une partie des liens de certaines pages : ces contrôles sont à lire avec prudence.";

/** Rapport demandé par `?rapport=` ; absent ou inconnu : null (grille des huit rapports). Valeur répétée : la première. */
export function parseReportParam(search: Record<string, string | string[] | undefined>): AuditReportId | null {
  const raw = search.rapport;
  const v = Array.isArray(raw) ? raw[0] : raw;
  return typeof v === "string" && isAuditReportId(v) ? v : null;
}

/** Adresse de l'écran : la grille (sans rapport) ou un rapport. */
export function reportsHref(siteId: string, report: AuditReportId | null): string {
  const base = `/seo/${siteId}/audit/rapports`;
  return report ? `${base}?rapport=${report}` : base;
}

/** Adresse de la liste des problèmes filtrée sur un contrôle. */
export function checkProblemsHref(siteId: string, checkId: string): string {
  return `/seo/${siteId}/audit/problemes?controle=${encodeURIComponent(checkId)}`;
}

export type ReportCheckState = "problem" | "ok" | "disabled";

/** Un contrôle d'un rapport, prêt à afficher (sérialisable). */
export type ReportCheckView = {
  checkId: string;
  label: string;
  state: ReportCheckState;
  severity: AuditSeverity | null; // null hors état « problem »
  scope: "page" | "site";
  pages: number;
  occurrences: number;
  newCount: number | null;
  isCustom: boolean;
  usesLinks: boolean; // contrôle qui lit les liens : à lire avec prudence si `linksTruncated`
};

/** Entrée minimale de l'état d'un contrôle du catalogue (sous-ensemble de `CheckState`). */
export type CheckEnabledInput = { id: string; enabled: boolean };

const STATE_RANK: Record<ReportCheckState, number> = { problem: 0, ok: 1, disabled: 2 };

/**
 * Tous les contrôles du catalogue d'un rapport (hors informatifs, qui alimentent les répartitions) et les contrôles
 * personnalisés en problème rattachés au rapport. Un contrôle qui a des problèmes dans l'audit est « problem » même
 * s'il vient d'être désactivé (l'audit affiché date d'avant : la réévaluation retirera la ligne). Ordre : problèmes
 * (niveau, pages, libellé), puis sains, puis désactivés.
 */
export function buildReportChecks(report: AuditReportId, issues: readonly IssueRowView[], states: readonly CheckEnabledInput[]): ReportCheckView[] {
  const enabled = new Map(states.map((s) => [s.id, s.enabled]));
  const issueById = new Map(issues.filter((i) => i.report === report).map((i) => [i.checkId, i]));
  const out: ReportCheckView[] = [];
  const seen = new Set<string>();

  for (const def of checksByReport(report)) {
    if (def.informational) continue;
    seen.add(def.id);
    const issue = issueById.get(def.id);
    const usesLinks = def.needs?.includes("links") === true;
    if (issue) {
      out.push({ checkId: def.id, label: def.label, state: "problem", severity: issue.severity, scope: def.scope, pages: issue.pages, occurrences: issue.occurrences, newCount: issue.newCount, isCustom: false, usesLinks });
    } else {
      out.push({ checkId: def.id, label: def.label, state: enabled.get(def.id) === false ? "disabled" : "ok", severity: null, scope: def.scope, pages: 0, occurrences: 0, newCount: null, isCustom: false, usesLinks });
    }
  }
  // Contrôles personnalisés (ou identifiants hors catalogue) qui ont des problèmes dans ce rapport.
  for (const issue of issueById.values()) {
    if (seen.has(issue.checkId) || getCheck(issue.checkId)?.informational) continue;
    out.push({ checkId: issue.checkId, label: issue.label, state: "problem", severity: issue.severity, scope: issue.scope, pages: issue.pages, occurrences: issue.occurrences, newCount: issue.newCount, isCustom: issue.isCustom, usesLinks: false });
  }

  return out.sort(
    (a, b) =>
      STATE_RANK[a.state] - STATE_RANK[b.state] ||
      (a.severity ? SEVERITY_RANK[a.severity] : 0) - (b.severity ? SEVERITY_RANK[b.severity] : 0) ||
      b.pages - a.pages ||
      a.label.localeCompare(b.label, "fr") ||
      a.checkId.localeCompare(b.checkId),
  );
}

/** Nombre de contrôles par état. */
export function countChecksByState(checks: readonly ReportCheckView[]): Record<ReportCheckState, number> {
  const t: Record<ReportCheckState, number> = { problem: 0, ok: 0, disabled: 0 };
  for (const c of checks) t[c.state] += 1;
  return t;
}

export type ReportCountsInput = { report: AuditReportId; error: number; warning: number; notice: number };

/**
 * Les huit cartes de la grille : libellé et description du catalogue, compteurs de problèmes, et nombre de contrôles
 * ACTIFS du rapport (contrôles non informatifs non désactivés pour le site).
 */
export function buildReportSummaries(counts: readonly ReportCountsInput[], states: readonly CheckEnabledInput[]): ReportSummaryView[] {
  const enabled = new Map(states.map((s) => [s.id, s.enabled]));
  const byReport = new Map(counts.map((c) => [c.report, c]));
  return AUDIT_REPORTS.map((r) => {
    const c = byReport.get(r.id);
    const active = checksByReport(r.id).filter((d) => !d.informational && enabled.get(d.id) !== false).length;
    return { id: r.id, label: r.label, description: r.description, errors: c?.error ?? 0, warnings: c?.warning ?? 0, notices: c?.notice ?? 0, checksCount: active };
  });
}

/** Vrai si la mise en garde « liens plafonnés » doit s'afficher : liens plafonnés et rapport Maillage ou contrôle de liens présent. */
export function showLinksCaution(report: AuditReportId | null, checks: readonly ReportCheckView[], linksTruncated: boolean): boolean {
  if (!linksTruncated) return false;
  if (report === "maillage") return true;
  return checks.some((c) => c.usesLinks);
}

// --- Répartitions ---

const RESPONSE_TONES = ["good", "good", "warn", "bad"] as const;

/** Tranches de temps de réponse (forme de `loadResponseTimeDistribution` : quatre tranches dans l'ordre) → répartition. */
export function responseTimeToView(bands: readonly { id: string; label: string; count: number }[]): DistributionView {
  const buckets = bands.map((b, i) => ({ id: b.id, label: b.label, count: Math.max(0, b.count), tone: RESPONSE_TONES[Math.min(i, RESPONSE_TONES.length - 1)] }));
  return {
    id: "response-time",
    title: "Temps de réponse",
    description: "Délai de réponse du serveur pour les pages HTML lues sans redirection.",
    buckets,
    total: buckets.reduce((a, b) => a + b.count, 0),
  };
}

export type GroupCount = { value: number | null; count: number };

/** Regroupement (valeur, nombre de pages) de la profondeur → répartition. Valeur absente ou négative : ignorée. */
export function depthGroupsToView(groups: readonly GroupCount[]): DistributionView {
  const counts = DEPTH_BUCKETS.map(() => 0);
  for (const g of groups) {
    if (g.value === null || !Number.isFinite(g.value) || g.value < 0) continue;
    counts[Math.min(5, Math.floor(g.value))] += g.count;
  }
  const buckets = DEPTH_BUCKETS.map((d, i) => ({ id: d.id, label: d.label, tone: d.tone, count: counts[i] }));
  return { id: "depth", title: "Profondeur des pages", description: "Nombre de clics depuis la page d'accueil.", buckets, total: counts.reduce((a, b) => a + b, 0) };
}

/** Regroupement (code HTTP, nombre de pages) → répartition. Code absent, inférieur à 200 ou à partir de 600 : « sans réponse ». */
export function statusGroupsToView(groups: readonly GroupCount[]): DistributionView {
  const counts = STATUS_BUCKETS.map(() => 0);
  for (const g of groups) {
    const c = g.value;
    if (c === null || !Number.isFinite(c) || c < 200 || c >= 600) counts[4] += g.count;
    else counts[Math.floor(c / 100) - 2] += g.count;
  }
  const buckets = STATUS_BUCKETS.map((d, i) => ({ id: d.id, label: d.label, tone: d.tone, count: counts[i] }));
  return { id: "status", title: "Codes de réponse HTTP", description: "Réponse du serveur pour chaque page explorée.", buckets, total: counts.reduce((a, b) => a + b, 0) };
}

export type SchemaTypeRow = { type: string; count: number };
export type SchemaTypesView = { rows: SchemaTypeRow[]; hiddenTypes: number; max: number };

/** Types de données structurées : les plus fréquents d'abord, au plus `limit` lignes ; le reste est compté à part. */
export function schemaTypesToView(rows: readonly SchemaTypeRow[], limit = 12): SchemaTypesView {
  const clean = rows.filter((r) => r.type !== "" && r.count > 0).sort((a, b) => b.count - a.count || a.type.localeCompare(b.type));
  const shown = clean.slice(0, Math.max(0, limit));
  return { rows: shown, hiddenTypes: clean.length - shown.length, max: shown.reduce((m, r) => Math.max(m, r.count), 0) };
}

/** Largeur (0-100) de la barre d'un type par rapport au plus fréquent. */
export function schemaBarWidth(count: number, max: number): number {
  return max > 0 ? Math.max(0, Math.min(100, (count / max) * 100)) : 0;
}
