/**
 * Lecture des problèmes d'un audit pour les écrans (lecture seule, aucune route).
 *
 * L'audit lu est, par défaut, le dernier audit SUCCESS non purgé du site. Un `auditId` explicite doit appartenir au
 * site (sinon 404), être terminé et ne pas être purgé (sinon 409). Aucun audit : réponse vide cohérente, pas d'erreur.
 * « count » = nombre de lignes AuditIssue (occurrences) ; « pageCount » = pages distinctes (0 pour un problème de site).
 * Les contrôles informatifs n'écrivent aucun problème : ils sont écartés si une ligne en porte quand même le nom.
 *
 * Impact Search Console : quand le site a des données (table GscPageDay, 28 derniers jours disponibles, voir gsc-impact.ts),
 * chaque contrôle de page porte la somme des impressions et des clics des PAGES DISTINCTES qu'il touche (une page absente de
 * Search Console compte pour 0 ; sans donnée du tout, ou pour un contrôle de site, la valeur est nulle) et la liste se trie par
 * impact. Calcul en mémoire bornée : pages de l'audit lues par lots, puis occurrences seulement pour les pages qui ont des
 * métriques, par paquets de 500 identifiants.
 */
import { prisma } from "@/lib/db";
import { HttpError, notFound } from "@/lib/http";
import { getCheck } from "./checks-catalog";
import { auditReferenceDate, loadGscPageMetrics, metricsForPage, type GscMetrics, type GscPageMetrics } from "./gsc-impact";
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
  /** Impressions (28 j) des pages distinctes touchées ; 0 si aucune n'a de données ; nul sans donnée Search Console ou pour un contrôle de site. */
  impressions: number | null;
  /** Clics (28 j) des pages distinctes touchées ; mêmes règles que `impressions`. */
  clicks: number | null;
  /** Une occurrence représentative (AuditIssue.id) pour « Créer une tâche » : celle de la page qui a le plus d'impressions s'il y a des données, sinon la plus petite id du contrôle ; nulle si aucune. */
  sampleIssueId: number | null;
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
/** Fenêtre Search Console utilisée pour l'impact (AAAA-MM-JJ) ; `hasGscData` faux = aucune donnée, impacts nuls. */
export type IssuesImpact = {
  hasGscData: boolean;
  windowStart: string | null;
  windowEnd: string | null;
  /** Dernier jour Search Console (AAAA-MM-JJ) si les données sont trop anciennes par rapport à la fin de l'audit (alors aucun impact, tri par gravité) ; sinon null. */
  staleLastDay: string | null;
};
export type IssuesSort = "impact" | "severity";
/** `sort` : tri réellement appliqué (« impact » seulement si le site a des données Search Console). */
export type AuditIssuesResult = { audit: AuditRef | null; issues: IssueSummary[]; totals: IssueTotals; impact: IssuesImpact; sort: IssuesSort } & AuditFlags;
/** `sort` : « impact » par défaut si le site a des données Search Console, « severity » sinon. */
export type IssuesOpts = { auditId?: string; report?: AuditReportId; severity?: AuditSeverity; sort?: IssuesSort; /** Métriques Search Console déjà chargées par l'appelant (voir loadGscMetricsForAudit). */ gscMetrics?: GscPageMetrics };
export type TopIssuesOpts = { auditId?: string; limit?: number };

export type IssuePageRow = {
  /** Identifiant de l'occurrence (AuditIssue.id), à passer à « Créer une tâche ». */
  issueId: number;
  pageId: number | null;
  url: string | null;
  statusCode: number | null;
  title: string | null;
  severity: AuditSeverity;
  detail: Record<string, unknown> | null;
  /** Impressions et clics (28 j) de la page ; nuls si la page est inconnue de Search Console, sans données, ou pour un problème de site. */
  impressions: number | null;
  clicks: number | null;
};
/** `gscStaleLastDay` : dernier jour Search Console si ses données sont périmées pour cet audit (impressions et clics nuls), sinon null. */
export type IssuePagesResult = { total: number; page: number; pageSize: number; rows: IssuePageRow[]; siteLevel: boolean; hasGscData: boolean; gscStaleLastDay: string | null };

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

const AUDIT_SELECT = { id: true, siteId: true, status: true, startedAt: true, finishedAt: true, healthScore: true, optimizationScore: true, errorCount: true, warningCount: true, noticeCount: true, pagesCrawled: true, detailsPurgedAt: true, reevaluateRequestedAt: true, queuedAt: true } as const;

/** Audit à lire ; nul si le site n'a aucun audit terminé non purgé (et qu'aucun `auditId` n'est demandé). */
async function resolveAudit(siteId: string, auditId?: string): Promise<{ audit: AuditRef; recalculating: boolean; referenceDate: Date | null } | null> {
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
      optimizationScore: row.optimizationScore,
      errorCount: row.errorCount,
      warningCount: row.warningCount,
      noticeCount: row.noticeCount,
      pagesCrawled: row.pagesCrawled,
    },
    recalculating: row.reevaluateRequestedAt !== null,
    referenceDate: auditReferenceDate(row),
  };
}

/** Pages distinctes par contrôle (un seul agrégat SQL, borné par le nombre de contrôles). */
async function pageCountsByCheck(auditId: string): Promise<Map<string, number>> {
  const rows = await prisma.$queryRaw<{ checkId: string; n: bigint | number }[]>`
    SELECT checkId AS checkId, COUNT(DISTINCT pageId) AS n FROM AuditIssue
    WHERE auditId = ${auditId} AND pageId IS NOT NULL GROUP BY checkId`;
  return new Map(rows.map((r) => [r.checkId, Number(r.n)]));
}

const PAGE_BATCH = 2000;
const ISSUE_PACKET = 500;

type CheckImpact = { impressions: number; clicks: number; sampleIssueId: number | null };
type ImpactData = { impact: IssuesImpact; byCheck: Map<string, CheckImpact>; minIds: Map<string, number> };

/** Plus petite id d'occurrence par contrôle (un seul groupBy). */
async function minIssueIds(auditId: string): Promise<Map<string, number>> {
  const rows = await prisma.auditIssue.groupBy({ by: ["checkId"], where: { auditId }, _min: { id: true } });
  const out = new Map<string, number>();
  for (const r of rows) if (r._min.id !== null) out.set(r.checkId, r._min.id);
  return out;
}

/** Métriques Search Console par identifiant de page de l'audit (seules les pages connues de Search Console), lues par lots. */
async function pageMetricsById(auditId: string, byKey: ReadonlyMap<string, GscMetrics>): Promise<Map<number, GscMetrics>> {
  const out = new Map<number, GscMetrics>();
  if (byKey.size === 0) return out;
  let cursor = 0;
  for (;;) {
    const pages = await prisma.auditPage.findMany({ where: { auditId, id: { gt: cursor } }, orderBy: { id: "asc" }, take: PAGE_BATCH, select: { id: true, url: true, finalUrl: true } });
    if (pages.length === 0) break;
    for (const p of pages) {
      const m = metricsForPage(p, byKey);
      if (m) out.set(p.id, m);
    }
    cursor = pages[pages.length - 1].id;
    if (pages.length < PAGE_BATCH) break;
  }
  return out;
}

/** Impact par contrôle : somme sur les pages distinctes qui ont des métriques ; les autres contrôles n'ont pas d'entrée (0 si données). */
async function loadImpact(siteId: string, auditId: string, referenceDate: Date | null, preloaded?: GscPageMetrics): Promise<ImpactData> {
  const [gsc, minIds] = await Promise.all([preloaded ?? loadGscPageMetrics(siteId, { referenceDate }), minIssueIds(auditId)]);
  const impact: IssuesImpact = { hasGscData: gsc.hasData, windowStart: gsc.windowStart, windowEnd: gsc.windowEnd, staleLastDay: gsc.stale ? gsc.lastDay : null };
  const byCheck = new Map<string, CheckImpact>();
  if (!gsc.hasData) return { impact, byCheck, minIds };
  const metrics = await pageMetricsById(auditId, gsc.byKey);
  const pageIds = [...metrics.keys()];
  const seen = new Map<string, Set<number>>();
  const best = new Map<string, { impressions: number; issueId: number }>();
  for (let i = 0; i < pageIds.length; i += ISSUE_PACKET) {
    const rows = await prisma.auditIssue.findMany({ where: { auditId, pageId: { in: pageIds.slice(i, i + ISSUE_PACKET) } }, select: { id: true, checkId: true, pageId: true } });
    for (const r of rows) {
      if (r.pageId === null) continue;
      const m = metrics.get(r.pageId);
      if (!m) continue;
      let pages = seen.get(r.checkId);
      if (!pages) seen.set(r.checkId, (pages = new Set()));
      let cur = byCheck.get(r.checkId);
      if (!cur) byCheck.set(r.checkId, (cur = { impressions: 0, clicks: 0, sampleIssueId: null }));
      if (!pages.has(r.pageId)) {
        pages.add(r.pageId);
        cur.impressions += m.impressions;
        cur.clicks += m.clicks;
      }
      const b = best.get(r.checkId);
      if (!b || m.impressions > b.impressions || (m.impressions === b.impressions && r.id < b.issueId)) best.set(r.checkId, { impressions: m.impressions, issueId: r.id });
    }
  }
  for (const [checkId, b] of best) {
    const cur = byCheck.get(checkId);
    if (cur) cur.sampleIssueId = b.issueId;
  }
  return { impact, byCheck, minIds };
}

type Loaded = { audit: AuditRef; issues: IssueSummary[]; impact: IssuesImpact } & AuditFlags;

const NO_FLAGS: AuditFlags = { recalculating: false, linksTruncated: false };

const NO_IMPACT: IssuesImpact = { hasGscData: false, windowStart: null, windowEnd: null, staleLastDay: null };

async function loadSummaries(siteId: string, auditId: string | undefined, withImpact = true, gscMetrics?: GscPageMetrics): Promise<Loaded | null> {
  const resolved = await resolveAudit(siteId, auditId);
  if (!resolved) return null;
  const { audit, recalculating, referenceDate } = resolved;
  const [groups, pageCounts, newCounts, linksTruncated, impactData] = await Promise.all([
    prisma.auditIssue.groupBy({ by: ["checkId", "severity"], where: { auditId: audit.id }, _count: { _all: true } }),
    pageCountsByCheck(audit.id),
    newIssueCountsSincePrevious(siteId, audit.id),
    loadLinksTruncated(audit.id),
    withImpact ? loadImpact(siteId, audit.id, referenceDate, gscMetrics) : Promise.resolve<ImpactData>({ impact: NO_IMPACT, byCheck: new Map(), minIds: new Map() }),
  ]);
  const { impact, byCheck, minIds } = impactData;
  /** Impact d'un contrôle de page : 0 si le site a des données mais qu'aucune page touchée n'en a ; nul sans donnée. */
  const impactOf = (checkId: string, scope: "page" | "site"): Pick<IssueSummary, "impressions" | "clicks" | "sampleIssueId"> => {
    const sample = byCheck.get(checkId)?.sampleIssueId ?? minIds.get(checkId) ?? null;
    if (!impact.hasGscData || scope === "site") return { impressions: null, clicks: null, sampleIssueId: sample };
    const c = byCheck.get(checkId);
    return { impressions: c?.impressions ?? 0, clicks: c?.clicks ?? 0, sampleIssueId: sample };
  };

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
        ...impactOf(checkId, "page"),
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
      ...impactOf(checkId, def ? def.scope : "page"),
      isCustom: false,
      name: null,
    });
  }
  return { audit, issues, impact, recalculating, linksTruncated };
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

/** Impressions puis clics décroissants (nul en dernier), puis le tri par niveau et nombre. */
const byImpact = (a: IssueSummary, b: IssueSummary) => nullLast(a.impressions, b.impressions) || nullLast(a.clicks, b.clicks) || byCount(a, b);
function nullLast(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b - a;
}

const emptyResult = (sort: IssuesSort = "severity"): AuditIssuesResult => ({ audit: null, issues: [], totals: totalsOf([]), impact: NO_IMPACT, sort, ...NO_FLAGS });

/**
 * Problèmes de l'audit. Tri `impact` (défaut si le site a des données Search Console) : impressions décroissantes, clics, puis
 * niveau (Erreur, Avertissement, Remarque) et nombre décroissant ; tri `severity` : niveau puis nombre. Les totaux portent sur la liste filtrée.
 */
export async function getAuditIssues(siteId: string, opts: IssuesOpts = {}): Promise<AuditIssuesResult> {
  const loaded = await loadSummaries(siteId, opts.auditId, true, opts.gscMetrics);
  if (!loaded) return emptyResult(opts.sort ?? "severity");
  let issues = loaded.issues;
  if (opts.report) issues = issues.filter((i) => i.report === opts.report);
  if (opts.severity) issues = issues.filter((i) => i.severity === opts.severity);
  const sort: IssuesSort = (opts.sort ?? "impact") === "impact" && loaded.impact.hasGscData ? "impact" : "severity";
  issues = [...issues].sort(sort === "impact" ? byImpact : byCount);
  return { audit: loaded.audit, issues, totals: totalsOf(issues), impact: loaded.impact, sort, recalculating: loaded.recalculating, linksTruncated: loaded.linksTruncated };
}

/** Principaux problèmes (Vue d'ensemble) : par niveau puis nombre de pages concernées ; `limit` borné de 1 à 50 (10 par défaut). */
export async function getTopIssues(siteId: string, opts: TopIssuesOpts = {}): Promise<AuditIssuesResult> {
  const limit = Math.max(1, Math.min(Math.floor(Number.isFinite(opts.limit) ? (opts.limit as number) : 10), 50));
  const loaded = await loadSummaries(siteId, opts.auditId);
  if (!loaded) return emptyResult();
  const issues = [...loaded.issues].sort(byPages).slice(0, limit);
  return { audit: loaded.audit, issues, totals: totalsOf(issues), impact: loaded.impact, sort: "severity", recalculating: loaded.recalculating, linksTruncated: loaded.linksTruncated };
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
export async function listIssuePages(siteId: string, opts: { auditId?: string; checkId: string; page?: number; pageSize?: number; gscMetrics?: GscPageMetrics }): Promise<IssuePagesResult> {
  const def = getCheck(opts.checkId);
  if (!def && !opts.checkId.startsWith(CUSTOM_PREFIX)) throw notFound("Contrôle");
  const pageSize = Math.max(1, Math.min(Math.floor(Number.isFinite(opts.pageSize) ? (opts.pageSize as number) : 50), 200));
  const page = Math.max(1, Math.floor(Number.isFinite(opts.page) ? (opts.page as number) : 1));
  const siteLevel = def?.scope === "site";
  const resolved = await resolveAudit(siteId, opts.auditId);
  if (!resolved) return { total: 0, page, pageSize, rows: [], siteLevel, hasGscData: false, gscStaleLastDay: null };
  const audit = resolved.audit;

  const sevOf = (s: string): AuditSeverity => (isSeverity(s) ? s : "NOTICE");
  if (siteLevel) {
    const row = await prisma.auditIssue.findFirst({ where: { auditId: audit.id, checkId: opts.checkId }, orderBy: { id: "asc" }, select: { id: true, severity: true, detail: true } });
    const rows: IssuePageRow[] = row
      ? [{ issueId: row.id, pageId: null, url: null, statusCode: null, title: null, severity: sevOf(row.severity), detail: parseDetail(row.detail), impressions: null, clicks: null }]
      : [];
    return { total: rows.length, page, pageSize, rows, siteLevel: true, hasGscData: false, gscStaleLastDay: null };
  }

  const where = { auditId: audit.id, checkId: opts.checkId };
  const [total, found, gsc] = await Promise.all([
    prisma.auditIssue.count({ where }),
    prisma.auditIssue.findMany({
      where,
      orderBy: [{ page: { url: "asc" } }, { id: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: { id: true, pageId: true, severity: true, detail: true, page: { select: { url: true, finalUrl: true, statusCode: true, title: true } } },
    }),
    opts.gscMetrics ?? loadGscPageMetrics(siteId, { referenceDate: resolved.referenceDate }),
  ]);
  const rows: IssuePageRow[] = found.map((r) => {
    const m = gsc.hasData && r.page ? metricsForPage(r.page, gsc.byKey) : null;
    return {
      issueId: r.id,
      pageId: r.pageId,
      url: r.page?.url ?? null,
      statusCode: r.page?.statusCode ?? null,
      title: r.page?.title ?? null,
      severity: sevOf(r.severity),
      detail: parseDetail(r.detail),
      impressions: m ? m.impressions : null,
      clicks: m ? m.clicks : null,
    };
  });
  return { total, page, pageSize, rows, siteLevel: false, hasGscData: gsc.hasData, gscStaleLastDay: gsc.stale ? gsc.lastDay : null };
}

/** Compteurs (occurrences) par rapport thématique et par niveau ; les contrôles informatifs n'y figurent pas, les contrôles personnalisés comptent dans leur rapport d'accueil. */
export async function getIssueCountsByReport(siteId: string, opts: { auditId?: string } = {}): Promise<IssueCountsResult> {
  const loaded = await loadSummaries(siteId, opts.auditId, false);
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
