/**
 * Mesures de vitesse PageSpeed d'un site (chantier « seo-audit »).
 *
 * Appelée par le job d'audit APRÈS finalizeAudit, hors file des audits (voir job-run.ts) : mesure les pages du site (mobile et
 * ordinateur) via `runSpeedSeries` et rattache les lignes à l'audit. Ne bloque jamais l'audit : ne lève aucune exception.
 *
 * Réévaluation : finalizeAudit étant passé avant la série, les contrôles `pagespeed-*` n'ont pas vu les mesures de cet audit.
 * Quand la série en a écrit au moins une (sans erreur) pour l'audit, et que l'audit est SUCCESS et non purgé, on pose
 * `SiteAudit.reevaluateRequestedAt` : le minuteur `auditReevaluateTick` du worker recalcule ensuite les contrôles.
 */
import { runSpeedSeries } from "../speed/measure";

/** Demande une réévaluation si l'audit a au moins une mesure sans erreur. Ne lève jamais. */
export async function requestReevaluationIfMeasured(auditId: string, now: Date = new Date()): Promise<boolean> {
  try {
    // Import différé : ce module reste importable sans base (tests de la délégation).
    const { prisma } = await import("@/lib/db");
    const written = await prisma.pageSpeedMeasure.count({ where: { auditId, error: null } });
    if (written === 0) return false;
    const res = await prisma.siteAudit.updateMany({
      where: { id: auditId, status: "SUCCESS", detailsPurgedAt: null },
      data: { reevaluateRequestedAt: now },
    });
    return res.count > 0;
  } catch {
    // Demande de réévaluation facultative : une erreur de base ne doit rien casser.
    return false;
  }
}

export async function runSpeedMeasures(siteId: string, opts?: { auditId?: string }): Promise<void> {
  try {
    const summary = await runSpeedSeries(siteId, { auditId: opts?.auditId });
    // Message en français, clé déjà masquée par runSpeedSeries : utile au journal quand la série s'arrête (quota, délai).
    if (summary.message) console.warn(`[vitesse] ${summary.message}`);
  } catch {
    // runSpeedSeries ne lève pas ; garde-fou pour que l'audit ne soit jamais bloqué.
  }
  if (opts?.auditId) await requestReevaluationIfMeasured(opts.auditId);
}
