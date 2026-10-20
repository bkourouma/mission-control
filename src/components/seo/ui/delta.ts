/** Logique pure des variations (évolution d'un indicateur par rapport à la période précédente). */

export type DeltaTone = "good" | "bad" | "neutral";
export type DeltaDirection = "up" | "down" | "flat";

/** En dessous de ce seuil (0,5 %), la variation est jugée neutre. */
export const NEUTRAL_THRESHOLD = 0.005;

/** Variation relative (0,12 = +12 %). null si la valeur précédente est absente ou nulle, ou si une valeur est invalide. */
export function relativeChange(current: number | null | undefined, previous: number | null | undefined): number | null {
  if (typeof current !== "number" || typeof previous !== "number") return null;
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous === 0) return null;
  return (current - previous) / Math.abs(previous);
}

/** Sens de la variation ; « flat » si nulle, absente ou sous le seuil de neutralité. */
export function deltaDirection(change: number | null | undefined): DeltaDirection {
  if (typeof change !== "number" || !Number.isFinite(change) || Math.abs(change) < NEUTRAL_THRESHOLD) return "flat";
  return change > 0 ? "up" : "down";
}

/** Tonalité : hausse = bonne, sauf `invert` (position : une baisse est une amélioration). */
export function deltaTone(change: number | null | undefined, opts: { invert?: boolean } = {}): DeltaTone {
  const direction = deltaDirection(change);
  if (direction === "flat") return "neutral";
  const improving = opts.invert ? direction === "down" : direction === "up";
  return improving ? "good" : "bad";
}
