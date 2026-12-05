/**
 * Courbes de taux de clic : recalcul des SEULS sites « dus » — SERVEUR seulement (worker).
 * Un site est dû s'il n'a aucune courbe, ou si au moins une de ses courbes a plus de `CTR_CURVE_MAX_AGE_DAYS` jours.
 * Les sites à jour ne sont pas touchés : un redémarrage du worker ne recalcule donc rien pour eux.
 */
import { prisma } from "@/lib/db";
import { CTR_CURVE_MAX_AGE_DAYS, recomputeCtrCurves, type RecomputeAllCtrResult } from "@/lib/seo/rank-ctr-store";

/** Identifiants des sites non archivés sans courbe ou avec une courbe trop ancienne (lecture de la base seulement), triés. */
export async function listSitesDueForCtrRecompute(now: Date = new Date()): Promise<string[]> {
  const cutoff = new Date(now.getTime() - CTR_CURVE_MAX_AGE_DAYS * 86_400_000);
  const sites = await prisma.site.findMany({
    where: { archivedAt: null, OR: [{ ctrCurves: { none: {} } }, { ctrCurves: { some: { computedAt: { lt: cutoff } } } }] },
    select: { id: true },
    orderBy: { id: "asc" },
  });
  return sites.map((s) => s.id);
}

/** Recalcule les courbes des sites dus, un par un ; l'échec d'un site n'arrête pas les autres. `sites` = nombre de sites dus parcourus. */
export async function recomputeDueCtrCurves(now: Date = new Date()): Promise<RecomputeAllCtrResult> {
  const ids = await listSitesDueForCtrRecompute(now);
  const result: RecomputeAllCtrResult = { sites: ids.length, calibrated: 0, skipped: 0, failed: 0 };
  for (const id of ids) {
    try {
      const curves = await recomputeCtrCurves(id, now);
      if (!curves) result.skipped++;
      else if (curves.all.calibrated) result.calibrated++;
    } catch {
      result.failed++;
    }
  }
  return result;
}
