/**
 * Courbe de taux de clic (CTR) par position, utilisée par tous les indicateurs de positions (F4).
 * PUR : aucun import de Prisma ni de Node. Les valeurs sont une estimation moyenne du marché, pas une mesure du site.
 *
 * - positions 1 à 10 : valeurs fixes (0,30 en première position) ;
 * - positions 11 à 20 : décroissance linéaire de 0,010 à 0,005 ;
 * - positions 21 à 50 : 0,003 ; positions 51 à 100 : 0,001 ;
 * - position absente (null) ou hors bornes (< 1 ou > 100) : 0.
 */
import { RANK_DEPTH } from "@/lib/seo/rank-types";

const TOP_TEN = [0.3, 0.15, 0.1, 0.07, 0.05, 0.04, 0.03, 0.025, 0.02, 0.018] as const;

function rateAt(position: number): number {
  if (position <= 10) return TOP_TEN[position - 1];
  if (position <= 20) return Math.round((0.01 - ((position - 11) * 0.005) / 9) * 1e5) / 1e5;
  if (position <= 50) return 0.003;
  return 0.001;
}

const TABLE: readonly number[] = Array.from({ length: RANK_DEPTH }, (_, i) => rateAt(i + 1));

/** Taux de clic d'une position (arrondie à l'entier le plus proche) ; 0 si null, non numérique ou hors de 1 à 100. */
export function ctrAt(position: number | null | undefined): number {
  if (position == null || !Number.isFinite(position)) return 0;
  const p = Math.round(position);
  if (p < 1 || p > RANK_DEPTH) return 0;
  return TABLE[p - 1];
}

/** Somme des taux de clic des positions 1 à 100 (clics de toute la page de résultats pour 1 recherche). */
export const CTR_TOTAL: number = TABLE.reduce((sum, v) => sum + v, 0);
