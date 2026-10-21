/**
 * Mesures de vitesse PageSpeed d'un site (chantier « seo-audit »).
 *
 * Propriétaire : lot 3. BOUCHON posé par le lot 0 : appelée par le job d'audit après finalizeAudit, cette fonction
 * ne bloque jamais l'audit. Le corps sera réécrit par le lot 3, pas la signature.
 */
export async function runSpeedMeasures(siteId: string, opts?: { auditId?: string }): Promise<void> {
  void siteId;
  void opts;
}
