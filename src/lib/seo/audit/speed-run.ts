/**
 * Mesures de vitesse PageSpeed d'un site (chantier « seo-audit »).
 *
 * Appelée par le job d'audit après finalizeAudit : mesure les pages du site (mobile et ordinateur) via
 * `runSpeedSeries` et rattache les lignes à l'audit. Ne bloque jamais l'audit : ne lève aucune exception.
 */
import { runSpeedSeries } from "../speed/measure";

export async function runSpeedMeasures(siteId: string, opts?: { auditId?: string }): Promise<void> {
  try {
    const summary = await runSpeedSeries(siteId, { auditId: opts?.auditId });
    // Message en français, clé déjà masquée par runSpeedSeries : utile au journal quand la série s'arrête (quota, délai).
    if (summary.message) console.warn(`[vitesse] ${summary.message}`);
  } catch {
    // runSpeedSeries ne lève pas ; garde-fou pour que l'audit ne soit jamais bloqué.
  }
}
