/**
 * Évaluation des contrôles d'un audit technique (chantier « seo-audit »).
 *
 * Propriétaire : lot 2. Ce fichier est un BOUCHON posé par le lot 0 pour servir de couture entre les lots : le corps
 * des fonctions sera réécrit, pas la signature. Les lots 1 (exploration) et 3 (vitesse) s'y branchent déjà.
 *
 * Règle : les contrôles informatifs (AuditCheckDef.informational) ne créent aucun AuditIssue comptée ; ils
 * n'entrent ni dans les compteurs ni dans le top 10 et ne servent qu'aux répartitions des rapports.
 */
import { prisma } from "@/lib/db";
import { computeHealthScore } from "./types";

async function loadAudit(auditId: string) {
  const audit = await prisma.siteAudit.findUnique({ where: { id: auditId }, select: { id: true, pagesCrawled: true } });
  if (!audit) throw new Error(`Audit introuvable : ${auditId}`);
  return audit;
}

/** Score du bouchon : aucun problème n'étant calculé, toutes les pages explorées sont sans erreur ; null si aucune page. */
function stubScore(pagesCrawled: number): number | null {
  return computeHealthScore(pagesCrawled, pagesCrawled);
}

/**
 * Fin d'audit : lira pages, liens, siteFacts et réglages, écrira les AuditIssue, les compteurs, le score de santé et
 * le statut SUCCESS. BOUCHON : passe l'audit en SUCCESS, finishedAt = maintenant, compteurs à 0, score recalculé ;
 * ne touche ni aux pages ni aux problèmes.
 */
export async function finalizeAudit(auditId: string): Promise<void> {
  const audit = await loadAudit(auditId);
  await prisma.siteAudit.update({
    where: { id: auditId },
    data: { status: "SUCCESS", finishedAt: new Date(), errorCount: 0, warningCount: 0, noticeCount: 0, healthScore: stubScore(audit.pagesCrawled) },
  });
}

/**
 * Réévaluation après changement d'un contrôle (activation, niveau, contrôle personnalisé). BOUCHON : recalcule
 * seulement les compteurs et le score ; le statut et finishedAt ne changent pas.
 */
export async function reevaluateAudit(auditId: string): Promise<void> {
  const audit = await loadAudit(auditId);
  await prisma.siteAudit.update({
    where: { id: auditId },
    data: { errorCount: 0, warningCount: 0, noticeCount: 0, healthScore: stubScore(audit.pagesCrawled) },
  });
}
