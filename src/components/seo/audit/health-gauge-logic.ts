/**
 * Logique pure de la jauge du score de santé : arrondi, affichage, géométrie de l'arc, texte alternatif, variation.
 * Aucune dépendance React : testée à part (health-gauge-logic.test.ts).
 */
import { HEALTH_BAND_LABELS, healthBand, type HealthBand } from "@/lib/seo/audit/types";
import { DASH, formatDecimal, formatDelta, pointsUnit } from "@/components/seo/ui/format";

/** Score valide ramené dans 0-100, ou null (absent, NaN, infini). */
export function normalizeScore(score: number | null | undefined): number | null {
  if (typeof score !== "number" || !Number.isFinite(score)) return null;
  return Math.min(100, Math.max(0, score));
}

/** Arrondi à une décimale. */
export function roundScore(score: number): number {
  return Math.round(score * 10) / 10;
}

/** Texte du score : « 87 » si entier, « 87,5 » sinon, « — » si absent. */
export function formatScore(score: number | null | undefined): string {
  const s = normalizeScore(score);
  if (s === null) return DASH;
  const r = roundScore(s);
  return Number.isInteger(r) ? String(r) : formatDecimal(r, 1);
}

/** Tranche du score, null si le score est absent. */
export function scoreBand(score: number | null | undefined): HealthBand | null {
  const s = normalizeScore(score);
  return s === null ? null : healthBand(s);
}

/** Angle balayé par l'arc de valeur, de 0° (vide) à 180° (plein) sur un demi-cercle. */
export function gaugeAngle(score: number | null | undefined): number {
  const s = normalizeScore(score);
  return s === null ? 0 : (s / 100) * 180;
}

/** Point du demi-cercle (centre cx, cy ; rayon r) à un angle balayé depuis la gauche, en sens horaire. */
export function gaugePoint(cx: number, cy: number, r: number, angleDeg: number): { x: number; y: number } {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: Math.round((cx - r * Math.cos(rad)) * 100) / 100, y: Math.round((cy - r * Math.sin(rad)) * 100) / 100 };
}

/** Tracé SVG d'un arc de demi-cercle de 0° jusqu'à `angleDeg` (chaîne vide si l'angle est nul). */
export function gaugeArcPath(cx: number, cy: number, r: number, angleDeg: number): string {
  if (!(angleDeg > 0)) return "";
  const angle = Math.min(180, angleDeg);
  const start = gaugePoint(cx, cy, r, 0);
  const end = gaugePoint(cx, cy, r, angle);
  return `M ${start.x} ${start.y} A ${r} ${r} 0 0 1 ${end.x} ${end.y}`;
}

/** Texte alternatif de la jauge. */
export function gaugeAltText(score: number | null | undefined): string {
  const s = normalizeScore(score);
  if (s === null) return "Score de santé indisponible : aucune page n'a été explorée.";
  return `Score de santé : ${formatScore(s)} sur 100, niveau ${HEALTH_BAND_LABELS[healthBand(s)].toLowerCase()}.`;
}

/** Variation du score en points (arrondie à 0,1), null si l'une des deux valeurs est absente. */
export function scoreDeltaPoints(score: number | null | undefined, previous: number | null | undefined): number | null {
  const a = normalizeScore(score);
  const b = normalizeScore(previous);
  if (a === null || b === null) return null;
  return Math.round((a - b) * 10) / 10;
}

/** Texte de la variation (« +4,4 pts »), « — » si indisponible. */
export function formatScoreDelta(delta: number | null): string {
  return delta === null ? DASH : formatDelta(delta, 1, pointsUnit(delta));
}
