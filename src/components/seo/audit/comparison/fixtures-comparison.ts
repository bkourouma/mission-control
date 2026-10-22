/**
 * Maquettes typées de l'écran « Comparaison » (tests et développement). Aucune donnée réelle.
 */
import { FIXTURE_AUDIT_CHOICES, FIXTURE_SCORE_POINTS } from "../fixtures-overview";
import type { CheckComparisonRowView, ComparisonData, ComparisonLoad } from "./comparison-logic";

/** Dix audits du plus récent au plus ancien ; le plus ancien est purgé. */
export const FIXTURE_HISTORY = FIXTURE_AUDIT_CHOICES;

export const FIXTURE_CHECK_ROWS: CheckComparisonRowView[] = [
  { checkId: "title-missing", label: "Titre manquant", severity: "WARNING", isCustom: false, scope: "page", newCount: 5, fixedCount: 0, unchangedCount: 12 },
  { checkId: "page-http-4xx", label: "Pages en erreur 4xx", severity: "ERROR", isCustom: false, scope: "page", newCount: 1, fixedCount: 2, unchangedCount: 0 },
  { checkId: "h1-missing", label: "H1 manquant", severity: "WARNING", isCustom: false, scope: "page", newCount: 0, fixedCount: 7, unchangedCount: 3 },
  { checkId: "custom:abc", label: "Pages sans prix", severity: "NOTICE", isCustom: true, scope: "page", newCount: 0, fixedCount: 0, unchangedCount: 4 },
  { checkId: "site-no-organization-schema", label: "Aucun balisage Organization ou WebSite sur le site", severity: "NOTICE", isCustom: false, scope: "site", newCount: 1, fixedCount: 0, unchangedCount: 0 },
];

export const FIXTURE_COMPARISON_DATA: ComparisonData = {
  from: FIXTURE_HISTORY[2],
  to: FIXTURE_HISTORY[1],
  checks: FIXTURE_CHECK_ROWS,
  pagesAdded: 14,
  pagesRemoved: 1,
};

const base = { kind: "loaded" as const, siteId: "site-1", history: FIXTURE_HISTORY, scores: FIXTURE_SCORE_POINTS, notice: null };

export const FIXTURE_LOAD_READY: ComparisonLoad = {
  ...base,
  selection: { fromId: FIXTURE_HISTORY[2].id, toId: FIXTURE_HISTORY[1].id },
  body: { kind: "ready", data: FIXTURE_COMPARISON_DATA },
};

export const FIXTURE_LOAD_SINGLE: ComparisonLoad = {
  ...base,
  history: FIXTURE_HISTORY.slice(0, 1),
  scores: [],
  selection: null,
  body: { kind: "single" },
};

export const FIXTURE_LOAD_PURGED: ComparisonLoad = {
  ...base,
  selection: { fromId: FIXTURE_HISTORY[9].id, toId: FIXTURE_HISTORY[0].id },
  body: {
    kind: "unavailable",
    message: "Le détail de l'audit du 26/07/2026 n'est plus conservé (seuls son score et ses compteurs le sont) : la comparaison détaillée est impossible.",
  },
};

export const FIXTURE_LOAD_EMPTY: ComparisonLoad = { kind: "no-audit" };
