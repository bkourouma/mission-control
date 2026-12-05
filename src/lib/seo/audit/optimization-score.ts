/**
 * Score d'optimisation d'un audit (second score, à côté du score de santé qui reste inchangé).
 *
 * Le score de santé ne regarde que les pages en erreur ; le score d'optimisation compte aussi les avertissements et les
 * remarques, pondérés par leur gravité.
 *
 * Formule :
 *   densité D = (1 × erreurs + 0,3 × avertissements + 0,05 × remarques) / pages comptées
 *   score     = 100 × e^(−D), arrondi à une décimale
 * - plafonné à 99,9 dès qu'il existe au moins un problème (100 seulement s'il n'y en a aucun) ;
 * - nul (null) si aucune page n'est comptée (score non calculable) ;
 * - les compteurs sont des OCCURRENCES (les mêmes que errorCount, warningCount et noticeCount de l'audit : problèmes de
 *   site compris, contrôles informatifs exclus) ; une entrée invalide ou négative est ramenée à 0.
 * Exemples : un avertissement par page donne environ 74,1 ; une erreur par page environ 36,8.
 */

export const OPTIMIZATION_WEIGHTS = { ERROR: 1, WARNING: 0.3, NOTICE: 0.05 } as const;

export type OptimizationInput = { errorCount: number; warningCount: number; noticeCount: number; pagesCounted: number };

const clean = (n: number): number => (Number.isFinite(n) && n > 0 ? n : 0);

/** Densité pondérée de problèmes par page ; null sans page comptée. */
export function optimizationDensity(input: OptimizationInput): number | null {
  const pages = clean(input.pagesCounted);
  if (pages <= 0) return null;
  const weighted =
    OPTIMIZATION_WEIGHTS.ERROR * clean(input.errorCount) +
    OPTIMIZATION_WEIGHTS.WARNING * clean(input.warningCount) +
    OPTIMIZATION_WEIGHTS.NOTICE * clean(input.noticeCount);
  return weighted / pages;
}

export function computeOptimizationScore(input: OptimizationInput): number | null {
  const density = optimizationDensity(input);
  if (density === null) return null;
  const any = clean(input.errorCount) + clean(input.warningCount) + clean(input.noticeCount) > 0;
  if (!any) return 100;
  const rounded = Math.round(100 * Math.exp(-density) * 10) / 10;
  return Math.min(rounded, 99.9);
}
