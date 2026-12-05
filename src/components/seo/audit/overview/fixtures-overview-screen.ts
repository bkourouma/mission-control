/**
 * Maquettes typées de la Vue d'ensemble (tests et développement). Aucune donnée réelle.
 */
import type { AuditRunApi } from "../api";
import { FIXTURE_DEPTH, FIXTURE_REPORTS, FIXTURE_RESPONSE_TIME, FIXTURE_SCORE_POINTS, FIXTURE_STATUS } from "../fixtures-overview";
import { FIXTURE_ISSUES } from "../fixtures-issues";
import { buildSeverityCounts, type OverviewBody, type OverviewDataView } from "./overview-logic";

/** Un audit réussi, modifiable champ par champ. */
export function fixtureRun(over: Partial<AuditRunApi> = {}): AuditRunApi {
  return {
    id: "audit-10",
    status: "SUCCESS",
    trigger: "SCHEDULED",
    queuedAt: "2026-10-18T02:00:00.000Z",
    startedAt: "2026-10-18T02:01:00.000Z",
    finishedAt: "2026-10-18T02:05:12.000Z",
    pagesDiscovered: 240,
    pagesCrawled: 236,
    errorCount: 12,
    warningCount: 30,
    noticeCount: 55,
    healthScore: 79,
    error: null,
    detailsPurged: false,
    progress: { pagesDiscovered: 240, pagesCrawled: 236, maxPages: 5000, percent: 100 },
    ...over,
  };
}

const CURRENT = { errorCount: 12, warningCount: 30, noticeCount: 55 };
const PREVIOUS = { errorCount: 16, warningCount: 28, noticeCount: 60 };

/** Avec un audit précédent (score 74, compteurs en baisse sauf les avertissements). */
export const FIXTURE_OVERVIEW_DATA: OverviewDataView = {
  auditId: "audit-10",
  score: 79,
  previousScore: 74,
  optimizationScore: 61.3,
  previousOptimizationScore: 55.8,
  hasPrevious: true,
  counts: buildSeverityCounts(CURRENT, PREVIOUS),
  pagesCrawled: 236,
  finishedAt: "2026-10-18T02:05:12.000Z",
  duration: "4 min 12 s",
  issues: FIXTURE_ISSUES,
  scorePoints: FIXTURE_SCORE_POINTS,
  distributions: [FIXTURE_RESPONSE_TIME, FIXTURE_DEPTH, FIXTURE_STATUS],
  reports: FIXTURE_REPORTS,
  linksTruncated: false,
  partialAudit: null,
};

/** Premier audit : aucune variation. */
export const FIXTURE_OVERVIEW_FIRST: OverviewDataView = {
  ...FIXTURE_OVERVIEW_DATA,
  previousScore: null,
  previousOptimizationScore: null,
  hasPrevious: false,
  counts: buildSeverityCounts(CURRENT, null),
  scorePoints: FIXTURE_SCORE_POINTS.slice(-1),
};

/** Audit antérieur au score d'optimisation : score de santé présent, optimisation absente. */
export const FIXTURE_OVERVIEW_OLD_AUDIT: OverviewDataView = { ...FIXTURE_OVERVIEW_DATA, optimizationScore: null, previousOptimizationScore: null };

/** Aucune page explorée : score absent. */
export const FIXTURE_OVERVIEW_NO_SCORE: OverviewDataView = { ...FIXTURE_OVERVIEW_DATA, score: null, optimizationScore: null, pagesCrawled: 0, issues: [] };

/** Liens tronqués par le robot. */
export const FIXTURE_OVERVIEW_TRUNCATED: OverviewDataView = { ...FIXTURE_OVERVIEW_DATA, linksTruncated: true };

/** Exploration arrêtée par le budget de temps, avec un Crawl-delay incompatible. */
export const FIXTURE_OVERVIEW_PARTIAL: OverviewDataView = {
  ...FIXTURE_OVERVIEW_DATA,
  partialAudit: { stoppedByTimeBudget: true, pagesNotCrawled: 1234, crawlDelayIncompatible: "Le Crawl-delay de robots.txt (30 s) ne permet pas d'explorer tout le site en 3 h." },
};

export const FIXTURE_BODY_DATA: OverviewBody = { kind: "data", data: FIXTURE_OVERVIEW_DATA };
export const FIXTURE_BODY_NONE: OverviewBody = { kind: "none" };
export const FIXTURE_BODY_PURGED: OverviewBody = { kind: "purged" };
export const FIXTURE_BODY_FAILED: OverviewBody = { kind: "failed", message: "Le site n'a pas répondu pendant l'exploration." };
export const FIXTURE_BODY_ERROR: OverviewBody = { kind: "error", message: "Les données de l'audit n'ont pas pu être lues pour le moment. Réessayez dans un instant." };
