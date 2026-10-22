/**
 * Maquettes typées de l'écran Rapports (tests et vérification visuelle). Identifiants réels du catalogue, valeurs fictives.
 * Jamais importées par du code de production.
 */
import type { IssueRowView } from "../types";
import { FIXTURE_REPORTS } from "../fixtures-overview";
import type { ReportDetailView, ReportsData } from "./reports-data";
import { buildReportChecks, depthGroupsToView, responseTimeToView, schemaTypesToView, statusGroupsToView } from "./reports-logic";

const issue = (p: Partial<IssueRowView> & Pick<IssueRowView, "checkId" | "label" | "severity" | "report">): IssueRowView => ({
  pages: 0,
  occurrences: 0,
  newCount: null,
  scope: "page",
  isCustom: false,
  ...p,
});

/** Problèmes du rapport Maillage interne (contrôles de liens) ; « page-one-outlink » est désactivé pour le site. */
export const FIXTURE_MAILLAGE_ISSUES: IssueRowView[] = [
  issue({ checkId: "page-orphan", label: "Pages orphelines", severity: "WARNING", report: "maillage", pages: 12, occurrences: 12, newCount: 3 }),
  issue({ checkId: "internal-link-broken", label: "Liens internes cassés", severity: "ERROR", report: "maillage", pages: 5, occurrences: 9, newCount: 0 }),
  issue({ checkId: "page-one-inlink", label: "Pages avec un seul lien entrant", severity: "NOTICE", report: "maillage", pages: 40, occurrences: 40, newCount: null }),
];
export const FIXTURE_CHECK_STATES = [{ id: "page-one-outlink", enabled: false }];

const maillage = FIXTURE_REPORTS.find((r) => r.id === "maillage")!;
const international = FIXTURE_REPORTS.find((r) => r.id === "international")!;
const performance = FIXTURE_REPORTS.find((r) => r.id === "performance")!;
const exploration = FIXTURE_REPORTS.find((r) => r.id === "exploration")!;
const balisage = FIXTURE_REPORTS.find((r) => r.id === "balisage")!;

export const FIXTURE_DETAIL_MAILLAGE: ReportDetailView = {
  summary: maillage,
  checks: buildReportChecks("maillage", FIXTURE_MAILLAGE_ISSUES, FIXTURE_CHECK_STATES),
  distributions: [],
  schemaTypes: null,
};

/** Rapport sans aucun problème (le contrôle « lang-invalid » est désactivé). */
export const FIXTURE_DETAIL_CLEAN: ReportDetailView = {
  summary: { ...international, errors: 0, warnings: 0, notices: 0 },
  checks: buildReportChecks("international", [], [{ id: "lang-invalid", enabled: false }]),
  distributions: [],
  schemaTypes: null,
};

export const FIXTURE_DETAIL_PERFORMANCE: ReportDetailView = {
  summary: performance,
  checks: buildReportChecks("performance", [], []),
  distributions: [
    responseTimeToView([
      { id: "response-fast", label: "Rapide (moins de 0,5 s)", count: 60 },
      { id: "response-correct", label: "Correct (0,5 à 1 s)", count: 25 },
      { id: "response-slow", label: "Lent (1 à 3 s)", count: 10 },
      { id: "response-very-slow", label: "Très lent (plus de 3 s)", count: 5 },
    ]),
  ],
  schemaTypes: null,
};

export const FIXTURE_DETAIL_EXPLORATION: ReportDetailView = {
  summary: exploration,
  checks: buildReportChecks("exploration", [], []),
  distributions: [
    depthGroupsToView([{ value: 0, count: 1 }, { value: 1, count: 20 }, { value: 2, count: 50 }, { value: 7, count: 4 }, { value: null, count: 2 }]),
    statusGroupsToView([{ value: 200, count: 70 }, { value: 301, count: 5 }, { value: 404, count: 2 }, { value: null, count: 1 }]),
  ],
  schemaTypes: null,
};

export const FIXTURE_DETAIL_BALISAGE: ReportDetailView = {
  summary: balisage,
  checks: buildReportChecks("balisage", [], []),
  distributions: [],
  schemaTypes: schemaTypesToView([
    { type: "Organization", count: 80 },
    { type: "BreadcrumbList", count: 60 },
    { type: "Article", count: 20 },
  ]),
};

const READY = { status: "ready", auditId: "audit-9", reports: FIXTURE_REPORTS, recalculating: false, linksTruncated: false } as const;

export const FIXTURE_DATA_GRID: ReportsData = { ...READY, detail: null };
export const FIXTURE_DATA_GRID_TRUNCATED: ReportsData = { ...READY, linksTruncated: true, detail: null };
export const FIXTURE_DATA_MAILLAGE: ReportsData = { ...READY, linksTruncated: true, detail: FIXTURE_DETAIL_MAILLAGE };
export const FIXTURE_DATA_CLEAN: ReportsData = { ...READY, detail: FIXTURE_DETAIL_CLEAN };
export const FIXTURE_DATA_PERFORMANCE: ReportsData = { ...READY, detail: FIXTURE_DETAIL_PERFORMANCE };
export const FIXTURE_DATA_EXPLORATION: ReportsData = { ...READY, detail: FIXTURE_DETAIL_EXPLORATION };
export const FIXTURE_DATA_BALISAGE: ReportsData = { ...READY, detail: FIXTURE_DETAIL_BALISAGE };
export const FIXTURE_DATA_NONE: ReportsData = { status: "none" };
export const FIXTURE_DATA_PURGED: ReportsData = { status: "purged" };
export const FIXTURE_DATA_ERROR: ReportsData = { status: "error", message: "Le détail de cet audit n'est plus conservé (seuls son score et ses compteurs le sont)." };
