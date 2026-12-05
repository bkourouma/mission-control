/**
 * Maquettes de l'écran « Problèmes » (tests et vérification visuelle ; jamais importées par du code de production).
 * Identifiants réels du catalogue ; tout est sérialisable comme les données venant de la page serveur.
 */
import { AUDIT_CHECKS } from "@/lib/seo/audit/checks-catalog";
import type { IssueRowView } from "../types";
import type { CheckView } from "./check-settings-logic";
import { VIEW_BROKEN, VIEW_SIMPLE } from "./fixtures-custom-checks";
import type { ProblemsScreenData } from "./problems-logic";

/** Tous les contrôles du catalogue, activés, au niveau par défaut. */
export const FIXTURE_CHECKS: CheckView[] = AUDIT_CHECKS.map((c) => ({
  id: c.id,
  label: c.label,
  report: c.report,
  scope: c.scope,
  defaultSeverity: c.defaultSeverity,
  severity: c.defaultSeverity,
  enabled: true,
  informational: c.informational === true,
}));

/** Premier contrôle non informatif du catalogue ayant la portée demandée. */
function pick(scope: "page" | "site", nth = 0): CheckView {
  const found = FIXTURE_CHECKS.filter((c) => !c.informational && c.scope === scope)[nth];
  if (!found) throw new Error("Maquette : contrôle du catalogue introuvable");
  return found;
}

const A = pick("page", 0);
const B = pick("page", 1);
const C = pick("page", 2);
const S = pick("site", 0);

function row(c: CheckView, pages: number, occurrences: number, newCount: number | null): IssueRowView {
  return {
    checkId: c.id,
    label: c.label,
    severity: c.severity,
    report: c.report,
    pages: c.scope === "site" ? 0 : pages,
    occurrences,
    newCount,
    scope: c.scope,
    isCustom: false,
  };
}

export const FIXTURE_ISSUE_A = row(A, 41, 52, 3);

const issues: IssueRowView[] = [
  FIXTURE_ISSUE_A,
  row(B, 12, 12, 0),
  row(C, 5, 9, null),
  row(S, 0, 1, 1),
  {
    checkId: VIEW_SIMPLE.checkId,
    label: VIEW_SIMPLE.name,
    severity: VIEW_SIMPLE.severity,
    report: VIEW_SIMPLE.report,
    pages: 7,
    occurrences: 7,
    newCount: 2,
    scope: "page",
    isCustom: true,
  },
];

function totalsOf(rows: IssueRowView[]) {
  const t = { checks: rows.length, occurrences: 0, error: 0, warning: 0, notice: 0 };
  for (const r of rows) {
    t.occurrences += r.occurrences;
    if (r.severity === "ERROR") t.error += r.occurrences;
    else if (r.severity === "WARNING") t.warning += r.occurrences;
    else t.notice += r.occurrences;
  }
  return t;
}

/** Audit normal : cinq problèmes, deux contrôles personnalisés. */
export const FIXTURE_PROBLEMS: ProblemsScreenData = {
  siteId: "site-1",
  auditId: "audit-1",
  recalculating: false,
  linksTruncated: false,
  issues,
  impact: { hasGscData: false, windowStart: null, windowEnd: null },
  sort: "severity",
  totals: totalsOf(issues),
  previousCounts: { error: 10, warning: 12, notice: 4 },
  checks: FIXTURE_CHECKS,
  customChecks: [VIEW_SIMPLE, VIEW_BROKEN],
};

/** Recalcul en cours et liens tronqués. */
export const FIXTURE_PROBLEMS_RECALC: ProblemsScreenData = { ...FIXTURE_PROBLEMS, recalculating: true, linksTruncated: true };

/** Deux contrôles désactivés (ils n'ont plus de problème) et un niveau modifié. */
export const FIXTURE_DISABLED_ID = B.id;
export const FIXTURE_PROBLEMS_DISABLED: ProblemsScreenData = (() => {
  const rows = issues.filter((i) => i.checkId !== B.id && i.checkId !== C.id);
  return {
    ...FIXTURE_PROBLEMS,
    issues: rows,
    totals: totalsOf(rows),
    checks: FIXTURE_CHECKS.map((c) => {
      if (c.id === B.id || c.id === C.id) return { ...c, enabled: false };
      if (c.id === A.id) return { ...c, severity: c.defaultSeverity === "NOTICE" ? "ERROR" : "NOTICE" };
      return c;
    }),
  };
})();

export const FIXTURE_CHECK_A = A;
export const FIXTURE_CHECK_SITE = S;

/** Site avec données Search Console : impressions, clics et occurrence représentative sur chaque problème de page. */
export const FIXTURE_PROBLEMS_IMPACT: ProblemsScreenData = {
  ...FIXTURE_PROBLEMS,
  impact: { hasGscData: true, windowStart: "2026-11-05", windowEnd: "2026-12-02" },
  sort: "impact",
  issues: issues.map((r, i) =>
    r.scope === "site" ? { ...r, impressions: null, clicks: null, sampleIssueId: 900 + i } : { ...r, impressions: (i + 1) * 100, clicks: (i + 1) * 3, sampleIssueId: 100 + i },
  ),
};
