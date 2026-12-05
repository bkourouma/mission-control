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

/** Quel score la jauge montre : la santé (pages en erreur) ou l'optimisation (erreurs, avertissements et remarques). */
export type GaugeKind = "health" | "optimization";

export const GAUGE_KIND_LABELS: Record<GaugeKind, string> = { health: "Score de santé", optimization: "Score d'optimisation" };

/** Texte alternatif de la jauge. */
export function gaugeAltText(score: number | null | undefined, kind: GaugeKind = "health"): string {
  const s = normalizeScore(score);
  const name = GAUGE_KIND_LABELS[kind];
  if (s === null) {
    return kind === "health" ? "Score de santé indisponible : aucune page n'a été explorée." : "Score d'optimisation indisponible : il sera calculé à partir du prochain audit.";
  }
  return `${name} : ${formatScore(s)} sur 100, niveau ${HEALTH_BAND_LABELS[healthBand(s)].toLowerCase()}.`;
}

/** Phrase visible sous les deux scores. */
export const SCORES_EXPLANATION =
  "Le score de santé ne compte que les pages en erreur. Le score d'optimisation compte aussi les avertissements et les remarques, avec un poids plus faible : un site peut être en bonne santé et avoir encore des optimisations à faire.";

/** Détail de la formule, en langage simple (infobulle). */
export const OPTIMIZATION_FORMULA_TIP =
  "Chaque erreur compte pleinement, chaque avertissement environ un tiers, chaque remarque beaucoup moins. Le total est rapporté au nombre de pages explorées, puis converti en note sur 100. Seul un site sans aucun problème obtient 100.";

/** Mention affichée à la place d'un score d'optimisation absent (audit antérieur à ce score). */
export const OPTIMIZATION_NULL_NOTE = "Score calculé à partir du prochain audit.";

/** Mention sous le score d'optimisation : seulement quand il manque alors que le score de santé existe. */
export function optimizationNote(health: number | null | undefined, optimization: number | null | undefined): string | null {
  return normalizeScore(optimization) === null && normalizeScore(health) !== null ? OPTIMIZATION_NULL_NOTE : null;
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
