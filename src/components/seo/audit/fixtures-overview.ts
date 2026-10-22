/**
 * Maquettes typées du kit Audit (aperçus, tests, développement des écrans). Aucune donnée réelle.
 */
import { AUDIT_REPORTS } from "@/lib/seo/audit/checks-catalog";
import { buildDepthDistribution, buildResponseTimeDistribution, buildStatusDistribution } from "./distributions-logic";
import type { AuditChoiceView, CompareView, DistributionView, ReportSummaryView, RunProgressView, ScorePointView } from "./types";

const COMPTEURS: Record<string, [number, number, number, number]> = {
  exploration: [3, 4, 2, 6],
  robots: [0, 1, 2, 3],
  https: [1, 0, 1, 3],
  international: [0, 0, 0, 2],
  performance: [0, 6, 4, 5],
  maillage: [5, 9, 12, 5],
  contenu: [8, 14, 20, 17],
  balisage: [0, 0, 3, 2],
};

/** Les 8 rapports réels (libellés et descriptions du catalogue), avec des compteurs fictifs ; « international » est vide de problèmes. */
export const FIXTURE_REPORTS: ReportSummaryView[] = AUDIT_REPORTS.map((r) => {
  const [errors, warnings, notices, checksCount] = COMPTEURS[r.id] ?? [0, 0, 0, 0];
  return { id: r.id, label: r.label, description: r.description, errors, warnings, notices, checksCount };
});

/** Même liste, tous compteurs à zéro (état « Aucun problème »). */
export const FIXTURE_REPORTS_CLEAN: ReportSummaryView[] = FIXTURE_REPORTS.map((r) => ({ ...r, errors: 0, warnings: 0, notices: 0 }));

/** Dix audits, un par semaine, du plus ancien au plus récent. */
export const FIXTURE_SCORE_POINTS: ScorePointView[] = [38, 42, 45, 51, 49, 57, 63, 68, 74, 79].map((score, i) => ({
  auditId: `audit-${i + 1}`,
  date: new Date(Date.UTC(2026, 6, 26 + i * 7, 6, 0, 0)).toISOString(),
  score,
  errors: Math.max(2, 40 - i * 4),
  warnings: Math.max(5, 60 - i * 3),
  notices: 80 - i * 2,
}));

export const FIXTURE_RESPONSE_TIME: DistributionView = buildResponseTimeDistribution([120, 240, 310, 480, 500, 520, 700, 1000, 1200, 1800, 2500, 3200, null]);
export const FIXTURE_DEPTH: DistributionView = buildDepthDistribution([0, 1, 1, 1, 2, 2, 2, 2, 3, 3, 4, 5, 6, null]);
export const FIXTURE_STATUS: DistributionView = buildStatusDistribution([200, 200, 200, 200, 200, 301, 301, 302, 404, 404, 500, null]);
/** Répartition vide (total 0). */
export const FIXTURE_DISTRIBUTION_EMPTY: DistributionView = buildResponseTimeDistribution([]);

export const FIXTURE_RUN_RUNNING: RunProgressView = {
  auditId: "audit-11",
  status: "RUNNING",
  trigger: "MANUAL",
  queuedAt: "2026-10-10T09:59:00.000Z",
  startedAt: "2026-10-10T10:00:00.000Z",
  pagesCrawled: 120,
  pagesDiscovered: 800,
  maxPages: 2000,
};
export const FIXTURE_RUN_QUEUED: RunProgressView = {
  ...FIXTURE_RUN_RUNNING,
  auditId: "audit-12",
  status: "QUEUED",
  startedAt: null,
  pagesCrawled: 0,
  pagesDiscovered: 0,
};

/** Dix derniers audits terminés, du plus récent au plus ancien ; le plus ancien est purgé. */
export const FIXTURE_AUDIT_CHOICES: AuditChoiceView[] = FIXTURE_SCORE_POINTS.map((p, i) => ({
  id: p.auditId,
  date: p.date,
  status: "SUCCESS" as const,
  trigger: i % 3 === 0 ? ("MANUAL" as const) : ("SCHEDULED" as const),
  score: p.score,
  errors: p.errors,
  warnings: p.warnings,
  notices: p.notices,
  pagesCrawled: 400 + i * 20,
  detailsPurged: i === 0,
})).reverse();

const [recent, , , , , , , , precedent] = FIXTURE_AUDIT_CHOICES;

export const FIXTURE_COMPARE: CompareView = {
  from: precedent,
  to: recent,
  newIssues: [
    { checkId: "page-http-4xx", label: "Pages en erreur 4xx", severity: "ERROR", pages: 2 },
    { checkId: "title-missing", label: "Titre manquant", severity: "WARNING", pages: 5 },
    { checkId: "page-redirect-temporary", label: "Pages en redirection temporaire (302)", severity: "WARNING", pages: 9 },
    { checkId: "image-alt-missing", label: "Images sans texte alternatif", severity: "NOTICE", pages: 14 },
  ],
  fixedIssues: [
    { checkId: "page-http-5xx", label: "Pages en erreur 5xx", severity: "ERROR", pages: 1 },
    { checkId: "h1-missing", label: "H1 manquant", severity: "WARNING", pages: 7 },
  ],
  pagesAdded: 14,
  pagesRemoved: 3,
  pagesAddedSample: ["https://exemple.test/blog/nouveaute-1", "https://exemple.test/blog/nouveaute-2", "https://exemple.test/services/audit"],
  pagesRemovedSample: ["https://exemple.test/ancienne-offre", "https://exemple.test/promo-2025"],
};
