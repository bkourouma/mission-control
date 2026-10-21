/**
 * Historique, évolution du score et comparaison de deux audits d'un site (lot 2, lecture seule).
 *
 * Identité d'un problème d'un audit à l'autre : (checkId, URL de la page), car les identifiants de pages changent à
 * chaque audit ; un problème de site (pageId nul) est identifié par (checkId, site). « Nouveau » = présent dans l'audit
 * récent et absent de l'audit de référence ; « corrigé » = l'inverse. Conséquences, assumées :
 *  - un problème d'une page qui a disparu du site compte comme corrigé ;
 *  - un problème d'une page ajoutée compte comme nouveau.
 * Les calculs se font en SQL groupé (jamais en chargeant tous les problèmes en mémoire). Les seules valeurs liées aux
 * requêtes SQL brutes sont des identifiants d'audit, un identifiant de contrôle et des entiers de pagination, tous
 * passés en paramètres liés (aucune valeur n'est insérée dans le texte SQL).
 */
import { prisma } from "@/lib/db";
import { HttpError, notFound } from "@/lib/http";
import { AUDIT_SEVERITIES, type AuditSeverity } from "./types";

export type AuditHistoryEntry = {
  id: string;
  startedAt: Date | null;
  finishedAt: Date | null;
  trigger: string;
  pagesCrawled: number;
  errorCount: number;
  warningCount: number;
  noticeCount: number;
  healthScore: number | null;
  detailsPurged: boolean;
};

export type ScorePoint = {
  auditId: string;
  date: string; // ISO
  healthScore: number;
  errorCount: number;
  warningCount: number;
  noticeCount: number;
};

export type AuditRef = {
  id: string;
  startedAt: Date | null;
  finishedAt: Date | null;
  healthScore: number | null;
  errorCount: number;
  warningCount: number;
  noticeCount: number;
  pagesCrawled: number;
};

export type Delta = { from: number | null; to: number | null; delta: number | null };

export type CheckComparison = { checkId: string; severity: AuditSeverity; newCount: number; fixedCount: number; unchangedCount: number };

export type AuditComparison = {
  to: AuditRef;
  from: AuditRef;
  score: Delta;
  counts: { error: Delta; warning: Delta; notice: Delta };
  checks: CheckComparison[];
  pages: { added: number; removed: number };
};

export type CompareOpts = { toAuditId?: string; fromAuditId?: string };
export type PageOpts = { page?: number; pageSize?: number };
export type PagedUrls = { total: number; page: number; pageSize: number; urls: string[] };

const DAY_MS = 86_400_000;

async function assertSite(siteId: string): Promise<void> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true } });
  if (!site) throw notFound("Site");
}

export async function listAuditHistory(siteId: string, limit = 10): Promise<AuditHistoryEntry[]> {
  await assertSite(siteId);
  const take = Math.max(1, Math.min(Math.floor(Number.isFinite(limit) ? limit : 10), 200));
  const rows = await prisma.siteAudit.findMany({
    where: { siteId, status: "SUCCESS" },
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    take,
    select: { id: true, startedAt: true, finishedAt: true, trigger: true, pagesCrawled: true, errorCount: true, warningCount: true, noticeCount: true, healthScore: true, detailsPurgedAt: true },
  });
  return rows.map(({ detailsPurgedAt, ...r }) => ({ ...r, detailsPurged: detailsPurgedAt !== null }));
}

export async function scoreEvolution(siteId: string, opts: { days?: number; limit?: number } = {}): Promise<ScorePoint[]> {
  await assertSite(siteId);
  const days = opts.days !== undefined && Number.isFinite(opts.days) && opts.days > 0 ? opts.days : 90;
  const limit = opts.limit !== undefined && Number.isFinite(opts.limit) && opts.limit > 0 ? Math.floor(opts.limit) : 120;
  const since = new Date(Date.now() - days * DAY_MS);
  const rows = await prisma.siteAudit.findMany({
    where: { siteId, status: "SUCCESS", healthScore: { not: null }, startedAt: { gte: since } },
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    take: limit,
    select: { id: true, startedAt: true, healthScore: true, errorCount: true, warningCount: true, noticeCount: true },
  });
  return rows
    .reverse()
    .map((r) => ({ auditId: r.id, date: (r.startedAt as Date).toISOString(), healthScore: r.healthScore as number, errorCount: r.errorCount, warningCount: r.warningCount, noticeCount: r.noticeCount }));
}

const REF_SELECT = { id: true, siteId: true, status: true, startedAt: true, finishedAt: true, healthScore: true, errorCount: true, warningCount: true, noticeCount: true, pagesCrawled: true, detailsPurgedAt: true } as const;

function frDate(d: Date | null): string {
  if (!d) return "date inconnue";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
}

/** Choisit les deux audits à comparer et refuse ce qui ne peut pas l'être (erreurs HttpError en français). */
async function resolvePair(siteId: string, opts: CompareOpts) {
  await assertSite(siteId);
  const find = async (id: string) => {
    const a = await prisma.siteAudit.findUnique({ where: { id }, select: REF_SELECT });
    if (!a || a.siteId !== siteId) throw notFound("Audit");
    return a;
  };
  const to = opts.toAuditId
    ? await find(opts.toAuditId)
    : await prisma.siteAudit.findFirst({ where: { siteId, status: "SUCCESS" }, orderBy: [{ startedAt: "desc" }, { id: "desc" }], select: REF_SELECT });
  if (!to) throw new HttpError(404, "Aucun audit terminé à comparer.");
  let from;
  if (opts.fromAuditId) from = await find(opts.fromAuditId);
  else {
    from = await prisma.siteAudit.findFirst({
      where: { siteId, status: "SUCCESS", id: { not: to.id }, ...(to.startedAt ? { startedAt: { lte: to.startedAt } } : {}) },
      orderBy: [{ startedAt: "desc" }, { id: "desc" }],
      select: REF_SELECT,
    });
    if (!from) throw new HttpError(404, "Aucun audit précédent à comparer.");
  }
  if (from.id === to.id) throw new HttpError(400, "Les deux audits à comparer sont identiques.");
  for (const a of [to, from]) {
    if (a.status !== "SUCCESS") throw new HttpError(409, "Un des deux audits n'est pas terminé : la comparaison est impossible.");
  }
  for (const a of [from, to]) {
    if (a.detailsPurgedAt) {
      throw new HttpError(409, `Le détail de l'audit du ${frDate(a.startedAt ?? a.finishedAt)} n'est plus conservé (seuls son score et ses compteurs le sont) : la comparaison détaillée est impossible.`);
    }
  }
  return { to, from };
}

const toRef = (a: { id: string; startedAt: Date | null; finishedAt: Date | null; healthScore: number | null; errorCount: number; warningCount: number; noticeCount: number; pagesCrawled: number }): AuditRef => ({
  id: a.id,
  startedAt: a.startedAt,
  finishedAt: a.finishedAt,
  healthScore: a.healthScore,
  errorCount: a.errorCount,
  warningCount: a.warningCount,
  noticeCount: a.noticeCount,
  pagesCrawled: a.pagesCrawled,
});

function delta(from: number | null, to: number | null): Delta {
  if (from === null || to === null) return { from, to, delta: null };
  return { from, to, delta: Math.round((to - from) * 10) / 10 };
}

function clampPage(opts: PageOpts): { page: number; pageSize: number } {
  const pageSize = Math.max(1, Math.min(Math.floor(Number.isFinite(opts.pageSize) ? (opts.pageSize as number) : 50), 200));
  const page = Math.max(1, Math.floor(Number.isFinite(opts.page) ? (opts.page as number) : 1));
  return { page, pageSize };
}

type CountRow = { checkId: string; kind: string; n: bigint | number };

export async function compareAudits(siteId: string, opts: CompareOpts = {}): Promise<AuditComparison> {
  const { to, from } = await resolvePair(siteId, opts);
  // Clés des problèmes : (contrôle, adresse de la page) ; la page homologue de l'autre audit est retrouvée par l'unique
  // [auditId, url] de AuditPage, puis son problème par l'index de AuditIssue.pageId : aucun balayage imbriqué.
  // Les problèmes de site (pageId nul) sont traités à part : (contrôle, site).
  const rows = await prisma.$queryRaw<CountRow[]>`
    SELECT i.checkId AS checkId, 'new' AS kind, COUNT(DISTINCT p.url) AS n
    FROM AuditIssue i JOIN AuditPage p ON p.id = i.pageId
    WHERE i.auditId = ${to.id}
      AND NOT EXISTS (SELECT 1 FROM AuditPage q JOIN AuditIssue j ON j.pageId = q.id WHERE q.auditId = ${from.id} AND q.url = p.url AND j.checkId = i.checkId)
    GROUP BY i.checkId
    UNION ALL
    SELECT i.checkId, 'fixed', COUNT(DISTINCT p.url)
    FROM AuditIssue i JOIN AuditPage p ON p.id = i.pageId
    WHERE i.auditId = ${from.id}
      AND NOT EXISTS (SELECT 1 FROM AuditPage q JOIN AuditIssue j ON j.pageId = q.id WHERE q.auditId = ${to.id} AND q.url = p.url AND j.checkId = i.checkId)
    GROUP BY i.checkId
    UNION ALL
    SELECT i.checkId, 'unchanged', COUNT(DISTINCT p.url)
    FROM AuditIssue i JOIN AuditPage p ON p.id = i.pageId
    WHERE i.auditId = ${to.id}
      AND EXISTS (SELECT 1 FROM AuditPage q JOIN AuditIssue j ON j.pageId = q.id WHERE q.auditId = ${from.id} AND q.url = p.url AND j.checkId = i.checkId)
    GROUP BY i.checkId
    UNION ALL
    SELECT i.checkId, 'new', COUNT(DISTINCT i.checkId)
    FROM AuditIssue i
    WHERE i.auditId = ${to.id} AND i.pageId IS NULL
      AND NOT EXISTS (SELECT 1 FROM AuditIssue j WHERE j.auditId = ${from.id} AND j.pageId IS NULL AND j.checkId = i.checkId)
    GROUP BY i.checkId
    UNION ALL
    SELECT i.checkId, 'fixed', COUNT(DISTINCT i.checkId)
    FROM AuditIssue i
    WHERE i.auditId = ${from.id} AND i.pageId IS NULL
      AND NOT EXISTS (SELECT 1 FROM AuditIssue j WHERE j.auditId = ${to.id} AND j.pageId IS NULL AND j.checkId = i.checkId)
    GROUP BY i.checkId
    UNION ALL
    SELECT i.checkId, 'unchanged', COUNT(DISTINCT i.checkId)
    FROM AuditIssue i
    WHERE i.auditId = ${to.id} AND i.pageId IS NULL
      AND EXISTS (SELECT 1 FROM AuditIssue j WHERE j.auditId = ${from.id} AND j.pageId IS NULL AND j.checkId = i.checkId)
    GROUP BY i.checkId`;

  const severities = await prisma.auditIssue.groupBy({ by: ["auditId", "checkId", "severity"], where: { auditId: { in: [to.id, from.id] } } });
  const sevOf = (auditId: string, checkId: string): AuditSeverity | null => {
    const hit = severities.find((s) => s.auditId === auditId && s.checkId === checkId && (AUDIT_SEVERITIES as readonly string[]).includes(s.severity));
    return hit ? (hit.severity as AuditSeverity) : null;
  };

  const byCheck = new Map<string, CheckComparison>();
  for (const r of rows) {
    const c = byCheck.get(r.checkId) ?? { checkId: r.checkId, severity: sevOf(to.id, r.checkId) ?? sevOf(from.id, r.checkId) ?? "NOTICE", newCount: 0, fixedCount: 0, unchangedCount: 0 };
    const n = Number(r.n);
    if (r.kind === "new") c.newCount += n;
    else if (r.kind === "fixed") c.fixedCount += n;
    else c.unchangedCount += n;
    byCheck.set(r.checkId, c);
  }
  const checks = [...byCheck.values()].sort((a, b) => b.newCount - a.newCount || b.fixedCount - a.fixedCount || a.checkId.localeCompare(b.checkId));

  const [added, removed] = await Promise.all([countPages(to.id, from.id), countPages(from.id, to.id)]);

  return {
    to: toRef(to),
    from: toRef(from),
    score: delta(from.healthScore, to.healthScore),
    counts: {
      error: delta(from.errorCount, to.errorCount),
      warning: delta(from.warningCount, to.warningCount),
      notice: delta(from.noticeCount, to.noticeCount),
    },
    checks,
    pages: { added, removed },
  };
}

/** Bornes du cache des nouveaux problèmes : 50 paires (audit récent, audit de référence), la plus ancienne est évincée. */
const NEW_COUNTS_CACHE_MAX = 50;
const newCountsCache = new Map<string, Map<string, number>>();
let newCountsVersion = 0;
const pairKey = (toId: string, fromId: string) => `${toId}|${fromId}`;

/** Vide les paires du cache qui contiennent cet audit (appelé à la fin de chaque réévaluation). */
export function invalidateNewIssueCounts(auditId: string): void {
  newCountsVersion += 1;
  for (const key of [...newCountsCache.keys()]) {
    if (key.split("|").includes(auditId)) newCountsCache.delete(key);
  }
}

/**
 * Problèmes nouveaux par contrôle (présents dans `toAuditId`, absents de `fromAuditId`), avec la même sémantique que
 * `compareAudits(...).checks[].newCount` mais en une seule requête groupée. Les contrôles sans problème nouveau sont
 * absents de la carte. Résultat mis en cache par paire (invalidé par invalidateNewIssueCounts) ; la carte renvoyée est une copie.
 */
export async function newIssueCounts(toAuditId: string, fromAuditId: string): Promise<Map<string, number>> {
  const key = pairKey(toAuditId, fromAuditId);
  const hit = newCountsCache.get(key);
  if (hit) return new Map(hit);
  const version = newCountsVersion;
  const rows = await prisma.$queryRaw<{ checkId: string; n: bigint | number }[]>`
    SELECT i.checkId AS checkId, COUNT(DISTINCT p.url) AS n
    FROM AuditIssue i JOIN AuditPage p ON p.id = i.pageId
    WHERE i.auditId = ${toAuditId}
      AND NOT EXISTS (SELECT 1 FROM AuditPage q JOIN AuditIssue j ON j.pageId = q.id WHERE q.auditId = ${fromAuditId} AND q.url = p.url AND j.checkId = i.checkId)
    GROUP BY i.checkId
    UNION ALL
    SELECT i.checkId, COUNT(DISTINCT i.checkId)
    FROM AuditIssue i
    WHERE i.auditId = ${toAuditId} AND i.pageId IS NULL
      AND NOT EXISTS (SELECT 1 FROM AuditIssue j WHERE j.auditId = ${fromAuditId} AND j.pageId IS NULL AND j.checkId = i.checkId)
    GROUP BY i.checkId`;
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.checkId, (counts.get(r.checkId) ?? 0) + Number(r.n));
  // Une invalidation survenue pendant le calcul rend le résultat suspect : on le renvoie sans le mémoriser.
  if (version === newCountsVersion) {
    newCountsCache.set(key, counts);
    while (newCountsCache.size > NEW_COUNTS_CACHE_MAX) {
      const oldest = newCountsCache.keys().next().value;
      if (oldest === undefined) break;
      newCountsCache.delete(oldest);
    }
  }
  return new Map(counts);
}

/**
 * Nouveaux problèmes par contrôle de l'audit depuis son précédent (résolu comme dans compareAudits) ; nul s'il n'y a pas
 * de précédent exploitable (aucun, purgé, audit non terminé).
 */
export async function newIssueCountsSincePrevious(siteId: string, auditId: string): Promise<Map<string, number> | null> {
  let pair;
  try {
    pair = await resolvePair(siteId, { toAuditId: auditId });
  } catch (e) {
    if (e instanceof HttpError) return null;
    throw e;
  }
  return newIssueCounts(pair.to.id, pair.from.id);
}

/** Nombre de pages de `inAudit` dont l'adresse est absente de `notInAudit`. */
async function countPages(inAudit: string, notInAudit: string): Promise<number> {
  const r = await prisma.$queryRaw<{ n: bigint | number }[]>`
    SELECT COUNT(*) AS n FROM AuditPage a
    WHERE a.auditId = ${inAudit} AND NOT EXISTS (SELECT 1 FROM AuditPage b WHERE b.auditId = ${notInAudit} AND b.url = a.url)`;
  return Number(r[0]?.n ?? 0);
}

async function pagesOnly(inAudit: string, notInAudit: string, pg: { page: number; pageSize: number }): Promise<PagedUrls> {
  const total = await countPages(inAudit, notInAudit);
  const offset = (pg.page - 1) * pg.pageSize;
  const rows = await prisma.$queryRaw<{ url: string }[]>`
    SELECT a.url AS url FROM AuditPage a
    WHERE a.auditId = ${inAudit} AND NOT EXISTS (SELECT 1 FROM AuditPage b WHERE b.auditId = ${notInAudit} AND b.url = a.url)
    ORDER BY a.url LIMIT ${pg.pageSize} OFFSET ${offset}`;
  return { total, page: pg.page, pageSize: pg.pageSize, urls: rows.map((r) => r.url) };
}

/** Adresses ajoutées (présentes dans l'audit récent seulement) ou disparues (présentes dans l'audit de référence seulement). */
export async function listComparedPages(siteId: string, opts: { kind: "added" | "removed" } & CompareOpts & PageOpts): Promise<PagedUrls> {
  const { to, from } = await resolvePair(siteId, opts);
  const pg = clampPage(opts);
  return opts.kind === "added" ? pagesOnly(to.id, from.id, pg) : pagesOnly(from.id, to.id, pg);
}

/**
 * Pages concernées par un contrôle, nouvelles (problème dans l'audit récent seulement) ou corrigées (dans l'audit de
 * référence seulement), triées par adresse. Les problèmes de site (sans page) ne figurent pas dans cette liste.
 */
export async function listComparedIssuePages(siteId: string, opts: { checkId: string; kind: "new" | "fixed" } & CompareOpts & PageOpts): Promise<PagedUrls> {
  const { to, from } = await resolvePair(siteId, opts);
  const pg = clampPage(opts);
  const [inId, notInId] = opts.kind === "new" ? [to.id, from.id] : [from.id, to.id];
  const offset = (pg.page - 1) * pg.pageSize;
  // Page homologue de l'autre audit par [auditId, url] (unique), puis son problème par l'index de AuditIssue.pageId.
  const totalRows = await prisma.$queryRaw<{ n: bigint | number }[]>`
    SELECT COUNT(DISTINCT p.url) AS n FROM AuditIssue i JOIN AuditPage p ON p.id = i.pageId
    WHERE i.auditId = ${inId} AND i.checkId = ${opts.checkId}
      AND NOT EXISTS (
        SELECT 1 FROM AuditPage q JOIN AuditIssue j ON j.pageId = q.id
        WHERE q.auditId = ${notInId} AND q.url = p.url AND j.checkId = i.checkId)`;
  const rows = await prisma.$queryRaw<{ url: string }[]>`
    SELECT DISTINCT p.url AS url FROM AuditIssue i JOIN AuditPage p ON p.id = i.pageId
    WHERE i.auditId = ${inId} AND i.checkId = ${opts.checkId}
      AND NOT EXISTS (
        SELECT 1 FROM AuditPage q JOIN AuditIssue j ON j.pageId = q.id
        WHERE q.auditId = ${notInId} AND q.url = p.url AND j.checkId = i.checkId)
    ORDER BY p.url LIMIT ${pg.pageSize} OFFSET ${offset}`;
  return { total: Number(totalRows[0]?.n ?? 0), page: pg.page, pageSize: pg.pageSize, urls: rows.map((r) => r.url) };
}
