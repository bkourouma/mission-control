/**
 * Totaux d'un audit après l'écriture des problèmes.
 *
 * Règles :
 * - Une page bloquée par robots.txt n'est pas une page explorée : absente du dénominateur ET du numérateur.
 * - Le score ne porte que sur les problèmes de pages ; les problèmes de site (pageId nul) n'y entrent pas.
 * - Les compteurs comptent des OCCURRENCES (une ligne AuditIssue = 1), problèmes de site inclus, hors contrôles
 *   informatifs (sécurité : le moteur n'en écrit pas) ; les contrôles personnalisés « custom:<id> » sont comptés.
 */
import { prisma } from "@/lib/db";
import { isInformational } from "./checks-catalog";
import { computeOptimizationScore } from "./optimization-score";
import { computeHealthScore } from "./types";

export type AuditTotals = {
  pagesCounted: number;
  pagesWithError: number;
  errorCount: number;
  warningCount: number;
  noticeCount: number;
  healthScore: number | null;
  /** Second score (voir optimization-score.ts) : compte aussi avertissements et remarques ; nul sans page comptée. */
  optimizationScore: number | null;
};

export async function computeAuditTotals(auditId: string): Promise<AuditTotals> {
  const audit = await prisma.siteAudit.findUnique({ where: { id: auditId }, select: { id: true } });
  if (!audit) throw new Error(`Audit introuvable : ${auditId}`);

  const pagesCounted = await prisma.auditPage.count({ where: { auditId, blockedByRobots: false } });

  // Compteurs par (contrôle, niveau) : agrégat en base, jamais toutes les lignes en mémoire.
  const perCheck = await prisma.auditIssue.groupBy({
    by: ["checkId", "severity"],
    where: { auditId },
    _count: { _all: true },
  });
  const informationalIds = [...new Set(perCheck.map((r) => r.checkId))].filter((id) => isInformational(id));

  let errorCount = 0;
  let warningCount = 0;
  let noticeCount = 0;
  for (const row of perCheck) {
    if (informationalIds.includes(row.checkId)) continue;
    if (row.severity === "ERROR") errorCount += row._count._all;
    else if (row.severity === "WARNING") warningCount += row._count._all;
    else if (row.severity === "NOTICE") noticeCount += row._count._all;
  }

  // Pages distinctes (non bloquées par robots.txt) portant au moins une erreur ; les problèmes de site sont exclus.
  const errorPages = await prisma.auditIssue.groupBy({
    by: ["pageId"],
    where: {
      auditId,
      severity: "ERROR",
      pageId: { not: null },
      page: { blockedByRobots: false },
      ...(informationalIds.length > 0 ? { checkId: { notIn: informationalIds } } : {}),
    },
  });
  const pagesWithError = errorPages.length;

  return {
    pagesCounted,
    pagesWithError,
    errorCount,
    warningCount,
    noticeCount,
    healthScore: computeHealthScore(pagesCounted - pagesWithError, pagesCounted),
    optimizationScore: computeOptimizationScore({ errorCount, warningCount, noticeCount, pagesCounted }),
  };
}

/**
 * Mêmes totaux que computeAuditTotals, calculés en mémoire sur les brouillons AVANT l'écriture (fonction pure).
 * `pagesCounted` : nombre de pages non bloquées par robots.txt (dénominateur, une requête count). `blockedPageIds` : pages
 * bloquées par robots.txt, dont les erreurs n'entrent pas dans « pages en erreur ». Règles identiques : occurrences par
 * niveau hors contrôles informatifs ; problèmes de site (pageId nul) comptés dans les compteurs mais hors score.
 */
export function totalsFromDrafts(
  drafts: Iterable<{ checkId: string; pageId: number | null; severity: string }>,
  pagesCounted: number,
  blockedPageIds: ReadonlySet<number> = new Set(),
): AuditTotals {
  let errorCount = 0;
  let warningCount = 0;
  let noticeCount = 0;
  const errorPages = new Set<number>();
  const informational = new Map<string, boolean>();
  for (const d of drafts) {
    let skip = informational.get(d.checkId);
    if (skip === undefined) {
      skip = isInformational(d.checkId);
      informational.set(d.checkId, skip);
    }
    if (skip) continue;
    if (d.severity === "ERROR") {
      errorCount++;
      if (d.pageId !== null && !blockedPageIds.has(d.pageId)) errorPages.add(d.pageId);
    } else if (d.severity === "WARNING") warningCount++;
    else if (d.severity === "NOTICE") noticeCount++;
  }
  const pagesWithError = errorPages.size;
  return {
    pagesCounted,
    pagesWithError,
    errorCount,
    warningCount,
    noticeCount,
    healthScore: computeHealthScore(pagesCounted - pagesWithError, pagesCounted),
    optimizationScore: computeOptimizationScore({ errorCount, warningCount, noticeCount, pagesCounted }),
  };
}

/**
 * Opération Prisma (non exécutée, utilisable dans `prisma.$transaction([...])`) qui écrit les totaux dans SiteAudit.
 * Sans `extra` : mise à jour par id, statut et dates inchangés. Avec `extra.status` : updateMany CONDITIONNEL
 * (`status: "RUNNING"`), de sorte qu'un audit CANCELED, FAILED ou déjà SUCCESS n'est jamais écrasé ; jamais
 * pagesCrawled ni pagesDiscovered.
 */
export function auditTotalsOp(auditId: string, totals: AuditTotals, extra?: { status?: "SUCCESS"; finishedAt?: Date }) {
  const data = {
    errorCount: totals.errorCount,
    warningCount: totals.warningCount,
    noticeCount: totals.noticeCount,
    healthScore: totals.healthScore,
    optimizationScore: totals.optimizationScore,
  };
  if (extra?.status) {
    return prisma.siteAudit.updateMany({
      where: { id: auditId, status: "RUNNING" },
      data: { ...data, status: extra.status, ...(extra.finishedAt ? { finishedAt: extra.finishedAt } : {}) },
    });
  }
  return prisma.siteAudit.update({ where: { id: auditId }, data: { ...data, ...(extra?.finishedAt ? { finishedAt: extra.finishedAt } : {}) } });
}

/** Écrit les totaux dans SiteAudit (voir auditTotalsOp pour la règle du statut) ; jamais pagesCrawled ni pagesDiscovered. */
export async function writeAuditTotals(
  auditId: string,
  totals: AuditTotals,
  extra?: { status?: "SUCCESS"; finishedAt?: Date },
): Promise<void> {
  await auditTotalsOp(auditId, totals, extra);
}
