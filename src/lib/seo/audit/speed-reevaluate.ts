/**
 * Demandes de réévaluation des contrôles `pagespeed-*` après une série de mesures (chantier « seo-audit »).
 *
 * Module volontairement SANS dépendance vers `speed/measure.ts` (évite un import circulaire : speed-run.ts et measure.ts
 * l'utilisent tous deux). La base est importée de façon différée, comme dans speed-run.ts.
 * Les deux fonctions ne lèvent jamais : la demande est facultative et ne doit rien casser.
 */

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

/**
 * Série à la demande (sans auditId) : demande la réévaluation du DERNIER audit SUCCESS non purgé du site
 * (même ordre que `resolveReadableAudit` : startedAt desc, id desc). Ne lève jamais ; faux si aucun audit lisible.
 * L'appelant ne l'appelle que si la série a écrit au moins une mesure sans erreur.
 */
export async function requestReevaluationForLatestAudit(siteId: string, now: Date = new Date()): Promise<boolean> {
  try {
    const { prisma } = await import("@/lib/db");
    const audit = await prisma.siteAudit.findFirst({
      where: { siteId, status: "SUCCESS", detailsPurgedAt: null },
      orderBy: [{ startedAt: "desc" }, { id: "desc" }],
      select: { id: true },
    });
    if (!audit) return false;
    const res = await prisma.siteAudit.updateMany({
      where: { id: audit.id, status: "SUCCESS", detailsPurgedAt: null },
      data: { reevaluateRequestedAt: now },
    });
    return res.count > 0;
  } catch {
    return false;
  }
}
