/**
 * Résolution des blocs de la source « Audit technique » (SiteAudit, AuditIssue, AuditPage).
 *
 * Règles :
 *  - un audit est « terminé » quand son statut est SUCCESS (QUEUED, RUNNING, FAILED et CANCELED sont ignorés) ;
 *  - valeur d'une période = l'audit terminé le plus récent dont la fin (finishedAt, jour local) est antérieure ou égale à la
 *    fin de la période ; celle de la période précédente = idem pour la période précédente. Si cet audit est plus ancien que
 *    la période, une note l'indique ;
 *  - quand aucun audit terminé ne tombe avant la fin de la période (audit lancé juste après), le dernier audit terminé est
 *    utilisé quand même, avec la légende « Dernier audit : 5 déc. 2026 (hors période) » ; il n'est jamais pris comme
 *    audit de comparaison ;
 *  - mesures : `health_score`, `errors`, `warnings`, `notices` (compteurs de l'audit), `issues` (leur somme),
 *    `pages_crawled`, `new_issues` (problèmes nouveaux par rapport à l'audit précédent, via `compare.ts` ; null sans audit
 *    précédent exploitable) ;
 *  - dimension `date` : un point ou une ligne par audit terminé dans la période (courbe, tableau) ;
 *  - dimensions `severity`, `check`, `page` : répartition de l'audit retenu pour la fin de la période. Les mesures
 *    `errors`, `warnings`, `notices` et `issues` y comptent les problèmes du groupe (un zéro est un vrai zéro) ;
 *    `new_issues` n'y est connue que par contrôle ; `health_score` et `pages_crawled` n'ont pas de sens par groupe (null) ;
 *  - `severity` vient des compteurs de l'audit, donc reste disponible pour un audit purgé ; `check` et `page` demandent le
 *    détail : un audit purgé (detailsPurgedAt) donne des listes vides et une note ;
 *  - par page : au plus les 2 000 pages qui ont le plus de problèmes.
 */
import { prisma } from "@/lib/db";
import { newIssueCountsSincePrevious } from "@/lib/seo/audit/compare";
import { getCheck } from "@/lib/seo/audit/checks-catalog";
import { AUDIT_SEVERITY_LABELS, type AuditSeverity } from "@/lib/seo/audit/types";
import { formatDayFr } from "@/lib/seo/period";
import type { DataBlock, ReportPeriod } from "../types";
import { dayEndExclusive, dayStart, finishGrouped, finishLine, finishMetric, localDay, type GroupRow } from "./common";
import { UNAVAILABLE_NOTE, blockPeriods, dimensionFor, emptyDataBlock, noDataNote } from "./helpers";
import type { ResolveContext, ResolvedDataBlock, ResolvedSeriesPoint } from "./types";

const MAX_AUDITS = 366;
const MAX_PAGES = 2000;
const PURGED_NOTE = "Le détail de cet audit n'est plus conservé (seuls son score et ses compteurs le sont).";

/** Ce qui est lu d'un audit terminé. */
export interface AuditRow {
  id: string;
  finishedAt: Date;
  healthScore: number | null;
  errorCount: number;
  warningCount: number;
  noticeCount: number;
  pagesCrawled: number;
  detailsPurgedAt: Date | null;
}

const SELECT = { id: true, finishedAt: true, healthScore: true, errorCount: true, warningCount: true, noticeCount: true, pagesCrawled: true, detailsPurgedAt: true } as const;

function toRow(r: { id: string; finishedAt: Date | null; healthScore: number | null; errorCount: number; warningCount: number; noticeCount: number; pagesCrawled: number; detailsPurgedAt: Date | null }): AuditRow {
  return { ...r, finishedAt: r.finishedAt as Date }; // finishedAt est filtré non nul à la lecture
}

/** Audit terminé le plus récent dont la fin est antérieure ou égale à la fin de la période. */
async function latestAudit(siteId: string, period: ReportPeriod): Promise<AuditRow | null> {
  const r = await prisma.siteAudit.findFirst({
    where: { siteId, status: "SUCCESS", finishedAt: { not: null, lt: dayEndExclusive(period.end) } },
    orderBy: [{ finishedAt: "desc" }, { id: "desc" }],
    select: SELECT,
  });
  return r ? toRow(r) : null;
}

/** Dernier audit terminé du site, quelle que soit la date (repli quand aucun audit ne précède la fin de la période). */
async function latestAuditEver(siteId: string): Promise<AuditRow | null> {
  const r = await prisma.siteAudit.findFirst({
    where: { siteId, status: "SUCCESS", finishedAt: { not: null } },
    orderBy: [{ finishedAt: "desc" }, { id: "desc" }],
    select: SELECT,
  });
  return r ? toRow(r) : null;
}

/** Audit retenu pour la fin de la période, sinon le dernier audit terminé (hors période). */
async function auditOrLatest(siteId: string, period: ReportPeriod): Promise<AuditRow | null> {
  return (await latestAudit(siteId, period)) ?? (await latestAuditEver(siteId));
}

/** Audits terminés dans la période, du plus ancien au plus récent. */
async function auditsIn(siteId: string, period: ReportPeriod): Promise<AuditRow[]> {
  const rows = await prisma.siteAudit.findMany({
    where: { siteId, status: "SUCCESS", finishedAt: { gte: dayStart(period.start), lt: dayEndExclusive(period.end) } },
    orderBy: [{ finishedAt: "asc" }, { id: "asc" }],
    take: MAX_AUDITS,
    select: SELECT,
  });
  return rows.map(toRow);
}

/** Total des problèmes nouveaux d'un audit depuis le précédent ; null sans audit précédent exploitable. */
async function newIssuesTotal(siteId: string, auditId: string): Promise<number | null> {
  const map = await newIssueCountsSincePrevious(siteId, auditId);
  if (!map) return null;
  let total = 0;
  for (const n of map.values()) total += n;
  return total;
}

/** Valeur d'une mesure pour un audit (fonction pure pour les compteurs). */
export function auditCounter(a: AuditRow, measure: string): number | null {
  switch (measure) {
    case "health_score":
      return a.healthScore;
    case "errors":
      return a.errorCount;
    case "warnings":
      return a.warningCount;
    case "notices":
      return a.noticeCount;
    case "issues":
      return a.errorCount + a.warningCount + a.noticeCount;
    case "pages_crawled":
      return a.pagesCrawled;
    default:
      return null;
  }
}

async function measureOf(siteId: string, a: AuditRow | null, measure: string): Promise<number | null> {
  if (!a) return null;
  return measure === "new_issues" ? newIssuesTotal(siteId, a.id) : auditCounter(a, measure);
}

/** Comptes par sévérité d'un groupe → valeurs des mesures de problèmes. */
export function severityValues(counts: Partial<Record<string, number>>): Record<string, number> {
  const e = counts.ERROR ?? 0;
  const w = counts.WARNING ?? 0;
  const n = counts.NOTICE ?? 0;
  const total = Object.values(counts).reduce<number>((s, v) => s + (v ?? 0), 0);
  return { errors: e, warnings: w, notices: n, issues: total };
}

/** Libellé de jour d'un audit ; une heure s'ajoute quand deux audits tombent le même jour. */
export function auditLabels(audits: AuditRow[]): string[] {
  const days = audits.map((a) => localDay(a.finishedAt));
  const pad = (n: number) => String(n).padStart(2, "0");
  return audits.map((a, i) => {
    const base = formatDayFr(days[i]);
    return days.filter((d) => d === days[i]).length > 1 ? `${base} ${pad(a.finishedAt.getHours())}:${pad(a.finishedAt.getMinutes())}` : base;
  });
}

/** Légende quand l'audit retenu ne tombe pas dans la période (avant son début, ou lancé après sa fin). */
export const STALE = (a: AuditRow, period: ReportPeriod): string | null => {
  const day = localDay(a.finishedAt);
  return day < period.start || day > period.end ? `Dernier audit : ${formatDayFr(day)} (hors période)` : null;
};

async function resolveMetric(block: DataBlock, ctx: ResolveContext, current: ReportPeriod, previous: ReportPeriod | null): Promise<ResolvedDataBlock> {
  if (block.type !== "metric") return emptyDataBlock(block, ctx, UNAVAILABLE_NOTE);
  const cur = await auditOrLatest(ctx.siteId, current);
  if (!cur) return finishMetric(block, ctx, null, null, noDataNote("d'audit technique"));
  const prev = previous ? await latestAudit(ctx.siteId, previous) : null;
  const [value, prevValue] = await Promise.all([measureOf(ctx.siteId, cur, block.measure), measureOf(ctx.siteId, prev, block.measure)]);
  const notes: string[] = [];
  const stale = STALE(cur, current);
  if (stale) notes.push(stale);
  if (block.measure === "new_issues" && value === null) notes.push("Aucun audit précédent exploitable à comparer.");
  return finishMetric(block, ctx, value, prevValue, notes.length ? notes.join(" ") : null);
}

async function resolveLine(block: DataBlock, ctx: ResolveContext, current: ReportPeriod, previous: ReportPeriod | null): Promise<ResolvedDataBlock> {
  if (block.type !== "line") return emptyDataBlock(block, ctx, UNAVAILABLE_NOTE);
  const pointsOf = async (audits: AuditRow[], measure: string): Promise<ResolvedSeriesPoint[]> =>
    Promise.all(audits.map(async (a) => ({ date: localDay(a.finishedAt), value: await measureOf(ctx.siteId, a, measure) })));
  let curAudits = await auditsIn(ctx.siteId, current);
  let fallback: AuditRow | null = null;
  if (curAudits.length === 0) {
    fallback = await auditOrLatest(ctx.siteId, current);
    if (fallback) curAudits = [fallback];
  }
  const prevAudits = previous ? await auditsIn(ctx.siteId, previous) : null;
  const series = await Promise.all(
    block.measures.map(async (m) => ({
      points: await pointsOf(curAudits, m),
      previousPoints: prevAudits ? await pointsOf(prevAudits, m) : null,
    })),
  );
  return finishLine(block, ctx, series, curAudits.length === 0 ? noDataNote("d'audit technique") : fallback ? STALE(fallback, current) : null);
}

type SeverityCount = { severity: string; n: number };

/** Répartition des problèmes de l'audit retenu pour une dimension autre que la date. */
async function groupsOf(ctx: ResolveContext, audit: AuditRow, dimension: string, measures: string[]): Promise<{ groups: GroupRow[]; note: string | null }> {
  const supported = new Set(["errors", "warnings", "notices", "issues"]);
  if (dimension === "check") supported.add("new_issues");
  const note = measures.every((m) => !supported.has(m)) ? "Cette mesure ne se répartit pas selon cette dimension." : null;
  const fill = (values: Record<string, number>): Record<string, number | null> => Object.fromEntries(measures.map((m) => [m, values[m] ?? null]));

  if (dimension === "severity") {
    const counts: Record<AuditSeverity, number> = { ERROR: audit.errorCount, WARNING: audit.warningCount, NOTICE: audit.noticeCount };
    const groups = (Object.keys(counts) as AuditSeverity[]).map((s) => ({ label: AUDIT_SEVERITY_LABELS[s], values: fill(severityValues({ [s]: counts[s] })) }));
    return { groups, note };
  }
  if (audit.detailsPurgedAt) return { groups: [], note: PURGED_NOTE };

  if (dimension === "check") {
    const rows = await prisma.auditIssue.groupBy({ by: ["checkId", "severity"], where: { auditId: audit.id, audit: { siteId: ctx.siteId } }, _count: { _all: true } });
    const byCheck = new Map<string, SeverityCount[]>();
    for (const r of rows) byCheck.set(r.checkId, [...(byCheck.get(r.checkId) ?? []), { severity: r.severity, n: r._count._all }]);
    const fresh = measures.includes("new_issues") ? await newIssueCountsSincePrevious(ctx.siteId, audit.id) : null;
    const groups: GroupRow[] = [...byCheck].map(([checkId, list]) => {
      const values: Record<string, number> = severityValues(Object.fromEntries(list.map((c) => [c.severity, c.n])));
      const row = fill(values);
      if (measures.includes("new_issues")) row.new_issues = fresh ? (fresh.get(checkId) ?? 0) : null;
      return { label: getCheck(checkId)?.label ?? checkId, values: row };
    });
    return { groups, note };
  }

  // page
  const rows = await prisma.$queryRaw<Array<{ url: string; e: bigint | number; w: bigint | number; n: bigint | number }>>`
    SELECT p.url AS url,
           SUM(CASE WHEN i.severity = 'ERROR' THEN 1 ELSE 0 END) AS e,
           SUM(CASE WHEN i.severity = 'WARNING' THEN 1 ELSE 0 END) AS w,
           SUM(CASE WHEN i.severity = 'NOTICE' THEN 1 ELSE 0 END) AS n
    FROM AuditIssue i
    JOIN AuditPage p ON p.id = i.pageId AND p.auditId = i.auditId
    JOIN SiteAudit a ON a.id = i.auditId AND a.siteId = ${ctx.siteId}
    WHERE i.auditId = ${audit.id}
    GROUP BY p.url
    ORDER BY e DESC, (e + w + n) DESC, p.url
    LIMIT ${MAX_PAGES}`;
  return { groups: rows.map((r) => ({ label: r.url, values: fill(severityValues({ ERROR: Number(r.e), WARNING: Number(r.w), NOTICE: Number(r.n) })) })), note };
}

export async function resolveAuditBlock(block: DataBlock, ctx: ResolveContext): Promise<ResolvedDataBlock> {
  const { current, previous } = blockPeriods(block, ctx);
  try {
    if (block.type === "metric") return await resolveMetric(block, ctx, current, previous);
    if (block.type === "line") return await resolveLine(block, ctx, current, previous);

    const dimension = dimensionFor(block.source, block.dimension).id;
    const measures = block.type === "table" ? block.measures : [block.measure];

    if (dimension === "date") {
      let audits = await auditsIn(ctx.siteId, current);
      let fallback: AuditRow | null = null;
      if (audits.length === 0) {
        fallback = await auditOrLatest(ctx.siteId, current);
        if (fallback) audits = [fallback];
      }
      const labels = auditLabels(audits);
      const groups: GroupRow[] = await Promise.all(
        audits.map(async (a, i) => ({ label: labels[i], values: Object.fromEntries(await Promise.all(measures.map(async (m) => [m, await measureOf(ctx.siteId, a, m)] as const))) })),
      );
      return finishGrouped(block, ctx, groups, audits.length === 0 ? noDataNote("d'audit technique") : fallback ? STALE(fallback, current) : null);
    }

    const audit = await auditOrLatest(ctx.siteId, current);
    if (!audit) return finishGrouped(block, ctx, [], noDataNote("d'audit technique"));
    const { groups, note } = await groupsOf(ctx, audit, dimension, measures);
    const notes = [STALE(audit, current), note].filter((n): n is string => n !== null);
    return finishGrouped(block, ctx, groups, notes.length ? notes.join(" ") : null);
  } catch (err) {
    console.error("[rapports] lecture de l'audit impossible", err instanceof Error ? err.message : "erreur inconnue");
    return emptyDataBlock(block, ctx, UNAVAILABLE_NOTE);
  }
}
