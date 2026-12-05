/**
 * Courbe de taux de clic (CTR) par position : SOURCE UNIQUE de l'application (indicateurs de positions F4, part de voix,
 * écran Concurrents via `competitors-rank.ts`). Ne dupliquez jamais cette courbe ailleurs.
 * PUR : aucun import de Prisma ni de Node. Les valeurs sont une estimation moyenne du marché, pas une mesure du site.
 *
 * - positions 1 à 10 : valeurs fixes (0,30 en première position) ;
 * - positions 11 à 20 : décroissance linéaire de 0,010 à 0,005 ;
 * - positions 21 à 50 : 0,003 ; positions 51 à 100 : 0,001 ;
 * - position absente (null) ou hors bornes (< 1 ou > 100) : 0.
 *
 * `ctrAt` est la courbe STANDARD et le reste (signature et valeurs inchangées). Les écrans Positions peuvent utiliser à la place la
 * courbe calibrée du site (`ctrFromCurve`, points calculés par `rank-ctr-calibration.ts`), passée en paramètre `CtrFn` facultatif.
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

/**
 * Une courbe de taux de clic : même contrat que `ctrAt` (position arrondie, 0 si null ou hors de 1 à 100). Les calculs des écrans
 * Positions la reçoivent en paramètre facultatif (défaut : `ctrAt`, la courbe standard).
 */
export type CtrFn = (position: number | null | undefined) => number;

/** Nombre de positions d'une courbe calibrée (`SeoCtrCurve.points`) : positions 1 à 20. */
export const CTR_CURVE_POSITIONS = 20;

/** Points de la courbe standard pour les positions 1 à 20 (indice 0 = position 1). */
export function standardCurvePoints(): number[] {
  return TABLE.slice(0, CTR_CURVE_POSITIONS);
}

/** Points utilisables : exactement 20 nombres finis entre 0 et 1. */
export function isValidCurvePoints(points: unknown): points is number[] {
  return (
    Array.isArray(points) &&
    points.length === CTR_CURVE_POSITIONS &&
    points.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1)
  );
}

/**
 * Courbe de taux de clic à partir des 20 points d'une courbe calibrée (indice 0 = position 1). Au-delà de la position 20 : valeur
 * standard, plafonnée à la valeur calibrée de la position 20 (la courbe ne remonte jamais). Points absents ou invalides : `ctrAt`.
 */
export function ctrFromCurve(points: readonly number[] | null | undefined): CtrFn {
  if (!isValidCurvePoints(points)) return ctrAt;
  const table = [...points];
  const last = table[CTR_CURVE_POSITIONS - 1];
  return (position) => {
    if (position == null || !Number.isFinite(position)) return 0;
    const p = Math.round(position);
    if (p < 1 || p > RANK_DEPTH) return 0;
    return p <= CTR_CURVE_POSITIONS ? table[p - 1] : Math.min(TABLE[p - 1], last);
  };
}
