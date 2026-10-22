import { prisma } from "@/lib/db";
import { claimNextAudit, enqueueDueAudits, failStaleAudits } from "./job-queue";
import { dropPendingSpeedSeries, requestInterrupt, runAudit, type JobDeps } from "./job-run";
import { AUDIT_INTERRUPTED_PREFIX } from "./schedule";

/**
 * Minuteurs du job d'audit (lot 1), appelés par le worker : planification (audits abandonnés, audits dus), exécution de la file
 * (un audit à la fois) et interruption à l'arrêt du worker.
 */

/** Plafond de sécurité : audits traités par appel de `runAuditQueue`. */
const MAX_AUDITS_PER_TICK = 50;

export const INTERRUPTED_MESSAGE = `${AUDIT_INTERRUPTED_PREFIX} : le serveur s'est arrêté. Il sera relancé automatiquement.`;

/** Marque les audits abandonnés et met en file ceux qui sont dus. Une erreur de l'un n'empêche pas l'autre. */
export async function scheduleAudits(now: Date = new Date()): Promise<{ failedStale: number; enqueued: number }> {
  let failedStale = 0;
  let enqueued = 0;
  const errors: unknown[] = [];
  try {
    failedStale = await failStaleAudits(now);
  } catch (err) {
    errors.push(err);
  }
  try {
    enqueued = await enqueueDueAudits(now);
  } catch (err) {
    errors.push(err);
  }
  if (errors.length === 2) throw errors[0];
  if (errors.length === 1) console.error(`[audit] planification partielle : ${errors[0] instanceof Error ? errors[0].message : "erreur inconnue"}`);
  return { failedStale, enqueued };
}

/** Exécute les audits en file, un à la fois ; renvoie le nombre d'audits traités. */
export async function runAuditQueue(deps?: Partial<JobDeps>): Promise<number> {
  let done = 0;
  while (done < MAX_AUDITS_PER_TICK) {
    let next: { id: string; siteId: string } | null;
    try {
      next = await claimNextAudit(deps?.now?.() ?? new Date());
    } catch (err) {
      if (done === 0) throw err;
      break;
    }
    if (!next) break;
    try {
      await runAudit(next.id, deps);
    } catch (err) {
      // Garde-fou : runAudit ne doit pas lever ; si c'est le cas, l'audit n'est pas laissé en RUNNING.
      console.error(`[audit] ${next.id} : erreur inattendue du job (${err instanceof Error ? err.name : "erreur"}).`);
      await prisma.siteAudit
        .updateMany({ where: { id: next.id, status: "RUNNING" }, data: { status: "FAILED", finishedAt: new Date(), error: "L'audit s'est arrêté sur une erreur inattendue." } })
        .catch(() => {});
    }
    done++;
  }
  return done;
}

/** Marque l'audit en cours comme interrompu (arrêt du worker). Sans effet s'il n'y en a pas ; ne lève jamais. */
export async function interruptRunningAudit(): Promise<void> {
  dropPendingSpeedSeries(); // séries PageSpeed pas encore commencées : abandonnées (celle en cours n'écrit que des mesures)
  try {
    const id = await requestInterrupt();
    if (!id) return;
    await prisma.siteAudit.updateMany({ where: { id, status: "RUNNING" }, data: { status: "FAILED", finishedAt: new Date(), error: INTERRUPTED_MESSAGE } });
  } catch (err) {
    console.error(`[audit] interruption impossible : ${err instanceof Error ? err.message : "erreur inconnue"}`);
  }
}
