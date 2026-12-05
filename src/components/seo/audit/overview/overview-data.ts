import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { listAuditHistory, scoreEvolution } from "@/lib/seo/audit/compare";
import { listAudits } from "@/lib/seo/audit/job-queue";
import { getAuditSettings } from "@/lib/seo/audit/schedule-settings";
import { getIssueCountsByReport, getTopIssues, loadResponseTimeDistribution } from "@/lib/seo/audit/score-issues";
import type { AuditRunApi } from "../api";
import { buildDepthDistribution, buildStatusDistribution } from "../distributions-logic";
import { historyEntryToChoice, issueToRowView, reportCountsToView, scorePointToView } from "../mappers";
import {
  buildSeverityCounts,
  chooseOverviewState,
  elapsedText,
  expandGroups,
  extractPartialAudit,
  extractTruncatedPages,
  pickActiveRun,
  pickLastRun,
  responseTimeToView,
  runToApi,
  scheduleLabel,
  type OverviewBody,
  type OverviewDataView,
  type PartialAuditNotice,
} from "./overview-logic";

/** Chargeur serveur de la Vue d'ensemble : lit les données et renvoie des objets sérialisables (jamais de JSX, jamais d'exception). */

const RUNS_LIMIT = 50;
const TOP_ISSUES = 10;
const TREND_DAYS = 365;
const TREND_LIMIT = 60;

const GENERIC_ERROR = "Les données de l'audit n'ont pas pu être lues pour le moment. Réessayez dans un instant.";

/** Props du panneau d'audit (tout est sérialisable). */
export type OverviewPanelData = {
  archived: boolean;
  activeRun: AuditRunApi | null;
  lastRun: AuditRunApi | null;
  scheduleText: string | null;
  truncatedPages: number;
};

export type OverviewLoad = { panel: OverviewPanelData; recalculating: boolean; body: OverviewBody };

/** Message à afficher : celui du serveur pour un refus métier (409 « audit purgé », 404...), sinon un texte français générique. */
export function errorMessageOf(err: unknown): string {
  if (err instanceof HttpError && err.status >= 400 && err.status < 500 && err.message.trim()) return err.message;
  return GENERIC_ERROR;
}

type Step1 = { ok: true; panel: OverviewPanelData; runs: AuditRunApi[] } | { ok: false; message: string };

/** Audits récents, réglages de planification et état d'archivage. */
async function loadPanel(siteId: string, now: Date): Promise<Step1> {
  try {
    const [items, settings, site] = await Promise.all([
      listAudits(siteId, { limit: RUNS_LIMIT }),
      getAuditSettings(siteId),
      prisma.site.findUnique({ where: { id: siteId }, select: { archivedAt: true } }),
    ]);
    const runs = items.map(runToApi);
    const archived = site?.archivedAt != null;
    const state = chooseOverviewState(runs);
    let truncatedPages = 0;
    if (state.kind === "data") {
      const row = await prisma.siteAudit.findFirst({ where: { id: state.run.id, siteId }, select: { siteFacts: true } });
      truncatedPages = extractTruncatedPages(row?.siteFacts);
    }
    return {
      ok: true,
      runs,
      panel: {
        archived,
        activeRun: pickActiveRun(runs),
        lastRun: pickLastRun(runs),
        // Un site archivé n'est plus audité automatiquement : pas de planification à annoncer.
        scheduleText: archived ? null : scheduleLabel(settings, siteId, now),
        truncatedPages,
      },
    };
  } catch (err) {
    return { ok: false, message: errorMessageOf(err) };
  }
}

/** Pages de l'audit regroupées par valeur d'une colonne (profondeur, code HTTP). */
async function groupedValues(auditId: string, column: "depth" | "statusCode"): Promise<(number | null)[]> {
  const groups = await prisma.auditPage.groupBy({ by: [column], where: { auditId }, _count: { _all: true } });
  return expandGroups(groups.map((g) => ({ value: g[column], count: g._count._all })));
}

async function loadData(siteId: string, auditId: string, run: AuditRunApi): Promise<{ data: OverviewDataView; recalculating: boolean }> {
  const [top, reports, points, history, responseTime, depths, codes, facts] = await Promise.all([
    getTopIssues(siteId, { auditId, limit: TOP_ISSUES }),
    getIssueCountsByReport(siteId, { auditId }),
    scoreEvolution(siteId, { days: TREND_DAYS, limit: TREND_LIMIT }),
    listAuditHistory(siteId, 2),
    loadResponseTimeDistribution(auditId),
    groupedValues(auditId, "depth"),
    groupedValues(auditId, "statusCode"),
    prisma.siteAudit.findFirst({ where: { id: auditId, siteId }, select: { siteFacts: true } }),
  ]);
  const partialAudit: PartialAuditNotice | null = extractPartialAudit(facts?.siteFacts);
  const ref = top.audit;
  const previousEntry = history.find((h) => h.id !== auditId) ?? null;
  const previous = previousEntry ? historyEntryToChoice(previousEntry) : null;
  const current = ref
    ? { errorCount: ref.errorCount, warningCount: ref.warningCount, noticeCount: ref.noticeCount }
    : { errorCount: run.errorCount, warningCount: run.warningCount, noticeCount: run.noticeCount };
  const data: OverviewDataView = {
    auditId,
    score: ref ? ref.healthScore : run.healthScore,
    previousScore: previous ? previous.score : null,
    optimizationScore: ref ? ref.optimizationScore ?? null : null,
    previousOptimizationScore: previous ? previous.optimizationScore ?? null : null,
    hasPrevious: previous !== null,
    counts: buildSeverityCounts(current, previous ? { errorCount: previous.errors, warningCount: previous.warnings, noticeCount: previous.notices } : null),
    pagesCrawled: ref ? ref.pagesCrawled : run.pagesCrawled,
    finishedAt: run.finishedAt ?? run.startedAt,
    duration: elapsedText(run.startedAt, run.finishedAt),
    issues: top.issues.map(issueToRowView),
    scorePoints: points.map(scorePointToView),
    distributions: [responseTimeToView(responseTime), buildDepthDistribution(depths), buildStatusDistribution(codes)],
    reports: reports.reports.map(reportCountsToView),
    linksTruncated: top.linksTruncated || reports.linksTruncated,
    partialAudit,
  };
  return { data, recalculating: top.recalculating || reports.recalculating };
}

/** Tout ce dont la page a besoin. Toute lecture est dans un try/catch : en cas d'échec, le corps devient un message d'erreur et le panneau reste. */
export async function loadOverview(siteId: string, now: Date = new Date()): Promise<OverviewLoad> {
  const step1 = await loadPanel(siteId, now);
  if (!step1.ok) {
    return {
      panel: { archived: false, activeRun: null, lastRun: null, scheduleText: null, truncatedPages: 0 },
      recalculating: false,
      body: { kind: "error", message: step1.message },
    };
  }
  const state = chooseOverviewState(step1.runs);
  if (state.kind !== "data") {
    const body: OverviewBody = state.kind === "failed" ? { kind: "failed", message: state.message } : { kind: state.kind };
    return { panel: step1.panel, recalculating: false, body };
  }
  try {
    const { data, recalculating } = await loadData(siteId, state.run.id, state.run);
    return { panel: step1.panel, recalculating, body: { kind: "data", data } };
  } catch (err) {
    return { panel: step1.panel, recalculating: false, body: { kind: "error", message: errorMessageOf(err) } };
  }
}
