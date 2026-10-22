/**
 * Demande de réévaluation d'un audit (lot 2). Ce module ne calcule RIEN et n'importe pas le moteur (checks-run) :
 * il est chargé par le processus web, qui ne doit jamais bloquer sa boucle d'événements sur ce travail.
 *
 * Flux :
 *  1. Une route qui change un contrôle (réglage, contrôle personnalisé) appelle requestReevaluation(siteId).
 *  2. requestReevaluation retrouve le dernier audit SUCCESS non purgé du site et pose SiteAudit.reevaluateRequestedAt
 *     à l'instant présent, puis répond tout de suite (202 côté route). Une nouvelle demande met la date à jour.
 *  3. Le worker (minuteur auditReevaluateTick, toutes les 15 s) appelle runReevaluationTick
 *     (checks-logic-recalc-tick.ts) : il réévalue chaque audit demandé, puis remet la colonne à nul SEULEMENT si
 *     elle porte encore la date lue avant le calcul. Une demande arrivée pendant le calcul change la date : la colonne
 *     est conservée et l'audit est recalculé au tick suivant (regroupement des demandes).
 *  4. Les lectures (score-issues.ts) exposent `recalculating` = reevaluateRequestedAt non nul.
 */
import { prisma } from "@/lib/db";

/** Dernier audit terminé et non purgé du site ; pose la demande de réévaluation en base et répond immédiatement. */
export async function requestReevaluation(siteId: string): Promise<{ auditId: string | null; recalculating: boolean }> {
  const audit = await prisma.siteAudit.findFirst({
    where: { siteId, status: "SUCCESS", detailsPurgedAt: null },
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    select: { id: true },
  });
  if (!audit) return { auditId: null, recalculating: false };
  await prisma.siteAudit.update({ where: { id: audit.id }, data: { reevaluateRequestedAt: new Date() } });
  return { auditId: audit.id, recalculating: true };
}
