/**
 * Lecture des problèmes d'un audit pour les écrans (lot 2, lecture seule, aucune route).
 *
 * L'audit lu est, par défaut, le dernier audit SUCCESS non purgé du site. Un `auditId` explicite doit appartenir au
 * site (sinon 404), être terminé et ne pas être purgé (sinon 409). Aucun audit : réponse vide cohérente, pas d'erreur.
 * « count » = nombre de lignes AuditIssue (occurrences) ; « pageCount » = pages distinctes (0 pour un problème de site).
 * Les contrôles informatifs n'écrivent aucun problème : ils sont écartés si une ligne en porte quand même le nom.
 */
import { prisma } from "@/lib/db";
import { HttpError, notFound } from "@/lib/http";
import { getCheck } from "./checks-catalog";
import { newIssueCountsSincePrevious, type AuditRef } from "./compare";
import { loadLinksTruncated } from "./checks-logic-data";
import { AUDIT_REPORT_IDS, AUDIT_REPORT_LABELS, AUDIT_SEVERITIES, type AuditReportId, type AuditSeverity } from "./types";

export { loadResponseTimeDistribution, loadSchemaTypeDistribution } from "./checks-logic-data";

export type IssueSummary = {
  checkId: string;
  label: string;
  report: AuditReportId | null;
  severity: AuditSeverity;
  scope: "page" | "site";
  count: number;
  pageCount: number;
  /** Problèmes nouveaux depuis l'audit précédent ; nul sans audit précédent ou si celui-ci est purgé. */
  newCount: number | null;
  isCustom: boolean;
  /** Nom du contrôle personnalisé (« Contrôle supprimé » si la ligne n'existe plus) ; nul pour un contrôle du catalogue. */
  name: string | null;
};

export type IssueTotals = {
  /** Nombre de contrôles en problème (lignes de `issues`). */
  checks: number;
  /** Occurrences (lignes AuditIssue), tous niveaux confondus puis par niveau. */
  occurrences: number;
  error: number;
  warning: number;
  notice: number;
};

/** `recalculating` : une réévaluation de l'audit est demandée (reevaluateRequestedAt non nul, traitée par le worker) ; `linksTruncated` : le robot a plafonné les liens de certaines pages (contrôles de liens à lire avec prudence). */
export type AuditFlags = { recalculating: boolean; linksTruncated: boolean };
export type AuditIssuesResult = { audit: AuditRef | null; issues: IssueSummary[]; totals: IssueTotals } & AuditFlags;
export type IssuesOpts = { auditId?: string; report?: AuditReportId; severity?: AuditSeverity };
export type TopIssuesOpts = { auditId?: string; limit?: number };

export type IssuePageRow = {
  pageId: number | null;
  url: string | null;
  statusCode: number | null;
  title: string | null;
  severity: AuditSeverity;
  detail: Record<string, unknown> | null;
};
export type IssuePagesResult = { total: number; page: number; pageSize: number; rows: IssuePageRow[]; siteLevel: boolean };

export type ReportCounts = { report: AuditReportId; label: string; error: number; warning: number; notice: number; total: number; checks: number };
export type IssueCountsResult = { audit: AuditRef | null; reports: ReportCounts[] } & AuditFlags;

const CUSTOM_PREFIX = "custom:";
const SEVERITY_RANK: Record<AuditSeverity, number> = { ERROR: 0, WARNING: 1, NOTICE: 2 };
const DELETED_CUSTOM_NAME = "Contrôle supprimé";

const isSeverity = (v: string): v is AuditSeverity => (AUDIT_SEVERITIES as readonly string[]).includes(v);
const isReportId = (v: string | null): v is AuditReportId => v !== null && (AUDIT_REPORT_IDS as readonly string[]).includes(v);

async function assertSite(siteId: string): Promise<void> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true } });
  if (!site) throw notFound("Site");
}

const AUDIT_SELECT = { id: true, siteId: true, status: true, startedAt: true, finishedAt: true, healthScore: true, errorCount: true, warningCount: true, noticeCount: true, pagesCrawled: true, detailsPurgedAt: true, reevaluateRequestedAt: true } as const;

/** Audit à lire ; nul si le site n'a aucun audit terminé non purgé (et qu'aucun `auditId` n'est demandé). */
async function resolveAudit(siteId: string, auditId?: string): Promise<{ audit: AuditRef; recalculating: boolean } | null> {
  await assertSite(siteId);
  const row = auditId
    ? await prisma.siteAudit.findUnique({ where: { id: auditId }, select: AUDIT_SELECT })
    : await prisma.siteAudit.findFirst({ where: { siteId, status: "SUCCESS", detailsPurgedAt: null }, orderBy: [{ startedAt: "desc" }, { id: "desc" }], select: AUDIT_SELECT });
  if (!row) {
    if (auditId) throw notFound("Audit");
    return null;
  }
  if (row.siteId !== siteId) throw notFound("Audit");
  if (row.status !== "SUCCESS") throw new HttpError(409, "Cet audit n'est pas terminé : ses problèmes ne sont pas encore disponibles.");
  if (row.detailsPurgedAt) throw new HttpError(409, "Le détail de cet audit n'est plus conservé (seuls son score et ses compteurs le sont).");
  return {
    audit: {
      id: row.id,
      startedAt: row.startedAt,
      finishedAt: row.finishedAt,
      healthScore: row.healthScore,
      errorCount: row.errorCount,
      warningCount: row.warningCount,
      noticeCount: row.noticeCount,
      pagesCrawled: row.pagesCrawled,
    },
    recalculating: row.reevaluateRequestedAt !== null,
  };
}

/** Pages distinctes par contrôle (un seul agrégat SQL, borné par le nombre de contrôles). */
async function pageCountsByCheck(auditId: string): Promise<Map<string, number>> {
  const rows = await prisma.$queryRaw<{ checkId: string; n: bigint | number }[]>`
    SELECT checkId AS checkId, COUNT(DISTINCT pageId) AS n FROM AuditIssue
    WHERE auditId = ${auditId} AND pageId IS NOT NULL GROUP BY checkId`;
  return new Map(rows.map((r) => [r.checkId, Number(r.n)]));
}

type Loaded = { audit: AuditRef; issues: IssueSummary[] } & AuditFlags;

const NO_FLAGS: AuditFlags = { recalculating: false, linksTruncated: false };

async function loadSummaries(siteId: string, auditId: string | undefined): Promise<Loaded | null> {
  const resolved = await resolveAudit(siteId, auditId);
  if (!resolved) return null;
  const { audit, recalculating } = resolved;
  const [groups, pageCounts, newCounts, linksTruncated] = await Promise.all([
    prisma.auditIssue.groupBy({ by: ["checkId", "severity"], where: { auditId: audit.id }, _count: { _all: true } }),
    pageCountsByCheck(audit.id),
    newIssueCountsSincePrevious(siteId, audit.id),
    loadLinksTruncated(audit.id),
  ]);

  // Fusion par contrôle (un audit n'écrit normalement qu'un niveau par contrôle ; le plus grave l'emporte sinon).
  const merged = new Map<string, { severity: AuditSeverity; count: number }>();
  for (const g of groups) {
    if (!isSeverity(g.severity)) continue;
    const cur = merged.get(g.checkId);
    if (!cur) merged.set(g.checkId, { severity: g.severity, count: g._count._all });
    else {
      cur.count += g._count._all;
      if (SEVERITY_RANK[g.severity] < SEVERITY_RANK[cur.severity]) cur.severity = g.severity;
    }
  }

  const customIds = [...merged.keys()].filter((id) => id.startsWith(CUSTOM_PREFIX)).map((id) => id.slice(CUSTOM_PREFIX.length));
  const customRows = customIds.length
    ? await prisma.siteCustomCheck.findMany({ where: { siteId, id: { in: customIds } }, select: { id: true, name: true, report: true } })
    : [];
  const customById = new Map(customRows.map((r) => [r.id, r]));

  const issues: IssueSummary[] = [];
  for (const [checkId, m] of merged) {
    const newCount = newCounts ? (newCounts.get(checkId) ?? 0) : null;
    if (checkId.startsWith(CUSTOM_PREFIX)) {
      const row = customById.get(checkId.slice(CUSTOM_PREFIX.length));
      const name = row ? row.name : DELETED_CUSTOM_NAME;
      issues.push({
        checkId,
        label: name,
        report: row && isReportId(row.report) ? row.report : null,
        severity: m.severity,
        scope: "page",
        count: m.count,
        pageCount: pageCounts.get(checkId) ?? 0,
        newCount,
        isCustom: true,
        name,
      });
      continue;
    }
    const def = getCheck(checkId);
    if (def?.informational) continue;
    issues.push({
      checkId,
      label: def ? def.label : checkId,
      report: def ? def.report : null,
      severity: m.severity,
      scope: def ? def.scope : "page",
      count: m.count,
      pageCount: pageCounts.get(checkId) ?? 0,
      newCount,
      isCustom: false,
      name: null,
    });
  }
  return { audit, issues, recalculating, linksTruncated };
}

const byCount = (a: IssueSummary, b: IssueSummary) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || b.count - a.count || a.checkId.localeCompare(b.checkId);
const byPages = (a: IssueSummary, b: IssueSummary) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || b.pageCount - a.pageCount || b.count - a.count || a.checkId.localeCompare(b.checkId);

function totalsOf(issues: IssueSummary[]): IssueTotals {
  const t: IssueTotals = { checks: issues.length, occurrences: 0, error: 0, warning: 0, notice: 0 };
  for (const i of issues) {
    t.occurrences += i.count;
    if (i.severity === "ERROR") t.error += i.count;
    else if (i.severity === "WARNING") t.warning += i.count;
    else t.notice += i.count;
  }
  return t;
}

/** Problèmes de l'audit, triés Erreur, Avertissement, Remarque puis nombre décroissant. Les totaux portent sur la liste filtrée. */
export async function getAuditIssues(siteId: string, opts: IssuesOpts = {}): Promise<AuditIssuesResult> {
  const loaded = await loadSummaries(siteId, opts.auditId);
  if (!loaded) return { audit: null, issues: [], totals: totalsOf([]), ...NO_FLAGS };
  let issues = loaded.issues;
  if (opts.report) issues = issues.filter((i) => i.report === opts.report);
  if (opts.severity) issues = issues.filter((i) => i.severity === opts.severity);
  issues = [...issues].sort(byCount);
  return { audit: loaded.audit, issues, totals: totalsOf(issues), recalculating: loaded.recalculating, linksTruncated: loaded.linksTruncated };
}

/** Principaux problèmes (Vue d'ensemble) : par niveau puis nombre de pages concernées ; `limit` borné de 1 à 50 (10 par défaut). */
export async function getTopIssues(siteId: string, opts: TopIssuesOpts = {}): Promise<AuditIssuesResult> {
  const limit = Math.max(1, Math.min(Math.floor(Number.isFinite(opts.limit) ? (opts.limit as number) : 10), 50));
  const loaded = await loadSummaries(siteId, opts.auditId);
  if (!loaded) return { audit: null, issues: [], totals: totalsOf([]), ...NO_FLAGS };
  const issues = [...loaded.issues].sort(byPages).slice(0, limit);
  return { audit: loaded.audit, issues, totals: totalsOf(issues), recalculating: loaded.recalculating, linksTruncated: loaded.linksTruncated };
}

function parseDetail(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Pages concernées par un problème, paginées (50 par défaut, 200 au plus) ; un problème de site renvoie une seule ligne sans page. */
export async function listIssuePages(siteId: string, opts: { auditId?: string; checkId: string; page?: number; pageSize?: number }): Promise<IssuePagesResult> {
  const def = getCheck(opts.checkId);
  if (!def && !opts.checkId.startsWith(CUSTOM_PREFIX)) throw notFound("Contrôle");
  const pageSize = Math.max(1, Math.min(Math.floor(Number.isFinite(opts.pageSize) ? (opts.pageSize as number) : 50), 200));
  const page = Math.max(1, Math.floor(Number.isFinite(opts.page) ? (opts.page as number) : 1));
  const siteLevel = def?.scope === "site";
  const resolved = await resolveAudit(siteId, opts.auditId);
  if (!resolved) return { total: 0, page, pageSize, rows: [], siteLevel };
  const audit = resolved.audit;

  const sevOf = (s: string): AuditSeverity => (isSeverity(s) ? s : "NOTICE");
  if (siteLevel) {
    const row = await prisma.auditIssue.findFirst({ where: { auditId: audit.id, checkId: opts.checkId }, orderBy: { id: "asc" }, select: { severity: true, detail: true } });
    const rows: IssuePageRow[] = row ? [{ pageId: null, url: null, statusCode: null, title: null, severity: sevOf(row.severity), detail: parseDetail(row.detail) }] : [];
    return { total: rows.length, page, pageSize, rows, siteLevel: true };
  }

  const where = { auditId: audit.id, checkId: opts.checkId };
  const [total, found] = await Promise.all([
    prisma.auditIssue.count({ where }),
    prisma.auditIssue.findMany({
      where,
      orderBy: [{ page: { url: "asc" } }, { id: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: { pageId: true, severity: true, detail: true, page: { select: { url: true, statusCode: true, title: true } } },
    }),
  ]);
  const rows: IssuePageRow[] = found.map((r) => ({
    pageId: r.pageId,
    url: r.page?.url ?? null,
    statusCode: r.page?.statusCode ?? null,
    title: r.page?.title ?? null,
    severity: sevOf(r.severity),
    detail: parseDetail(r.detail),
  }));
  return { total, page, pageSize, rows, siteLevel: false };
}

/** Compteurs (occurrences) par rapport thématique et par niveau ; les contrôles informatifs n'y figurent pas, les contrôles personnalisés comptent dans leur rapport d'accueil. */
export async function getIssueCountsByReport(siteId: string, opts: { auditId?: string } = {}): Promise<IssueCountsResult> {
  const loaded = await loadSummaries(siteId, opts.auditId);
  const reports: ReportCounts[] = AUDIT_REPORT_IDS.map((report) => ({ report, label: AUDIT_REPORT_LABELS[report], error: 0, warning: 0, notice: 0, total: 0, checks: 0 }));
  if (!loaded) return { audit: null, reports, ...NO_FLAGS };
  const byReport = new Map(reports.map((r) => [r.report, r]));
  for (const i of loaded.issues) {
    const r = i.report ? byReport.get(i.report) : undefined;
    if (!r) continue;
    r.checks += 1;
    r.total += i.count;
    if (i.severity === "ERROR") r.error += i.count;
    else if (i.severity === "WARNING") r.warning += i.count;
    else r.notice += i.count;
  }
  return { audit: loaded.audit, reports, recalculating: loaded.recalculating, linksTruncated: loaded.linksTruncated };
}
