/**
 * Estimation du 75e centile (p75) SANS garder les mesures — logique PURE.
 *
 * La table `SeoWebVitalDay` ne conserve, par (site, jour, page, appareil, métrique), que des compteurs EXACTS (bon / à améliorer /
 * mauvais / total) et UNE valeur `p75`. Deux mécanismes se complètent :
 *
 * 1. Mise à jour incrémentale (approximation stochastique de Robbins-Monro, en échelle logarithmique) : à chaque mesure x,
 *      u ← u + γₙ · (1{x > u} − 0,25),   u = ln(p75 + ε),   γₙ = C / nᴬ  (C = 1, A = 0,7, n = nombre de mesures après celle-ci).
 *    À l'équilibre, 25 % des mesures dépassent u : u tend vers le 75e centile. L'échelle logarithmique rend le pas indépendant
 *    de l'unité (ms ou score CLS) et borne l'effet d'une valeur aberrante (au plus ×1,6 à la 2e mesure, beaucoup moins ensuite).
 *    ε évite ln(0) : 1 ms pour les durées, 0,001 pour le CLS (souvent exactement 0).
 *    Précision mesurée par simulation (lois log-normales d'écart-type logarithmique 0,4 à 1,2, ordre aléatoire ; voir p75.test.ts),
 *    écart relatif au vrai p75 de l'échantillon : médiane ≈ 15 % à 5 mesures, ≈ 10 % à 20, ≈ 4 % à 100, ≈ 2 % à 1 000.
 *    Un ordre d'arrivée non aléatoire (ex. une page qui ralentit dans la journée) dégrade cette précision : c'est une estimation.
 *
 * 2. Encadrement par les compteurs exacts : le vrai p75 (rang ⌈0,75·n⌉) est « bon » si et seulement si au moins 75 % des mesures
 *    sont bonnes, « à améliorer » si bonnes + à améliorer ≥ 75 %, « mauvais » sinon. L'estimation est ramenée dans cet intervalle :
 *    la NOTE affichée (bon / à améliorer / mauvais) du p75 est donc toujours exacte, seule la valeur dans l'intervalle est approchée.
 *
 * Période de plusieurs jours (lecture) : p75 = moyenne des p75 journaliers pondérée par leurs nombres de mesures, puis même
 * encadrement par la somme des compteurs. Ce n'est pas le p75 exact de l'union des mesures (impossible sans les mesures), mais
 * il reste entre le plus petit et le plus grand p75 journalier et sa note est exacte.
 */
import { rateVital, VITAL_THRESHOLDS, type VitalMetric, type VitalRating } from "./metrics";

export const P75_STEP_SCALE = 1;
export const P75_STEP_DECAY = 0.7;
const LOG_OFFSET: Readonly<Record<VitalMetric, number>> = { LCP: 1, INP: 1, FCP: 1, TTFB: 1, CLS: 0.001 };

export interface VitalCounts {
  samples: number;
  goodCount: number;
  needsImprovementCount: number;
  poorCount: number;
}

export interface VitalCell extends VitalCounts {
  p75: number;
}

/** Plus petit nombre strictement supérieur à x à l'échelle utile (le seuil lui-même appartient à la classe inférieure). */
const justAbove = (x: number): number => x + Math.max(Math.abs(x) * 1e-9, 1e-12);

/** Classe où se trouve forcément le vrai p75, d'après les compteurs exacts ; null sans mesure. */
export function p75RatingFromCounts(counts: Omit<VitalCounts, "samples">): VitalRating | null {
  const total = counts.goodCount + counts.needsImprovementCount + counts.poorCount;
  if (total <= 0) return null;
  const rank = 0.75 * total; // le p75 est la mesure de rang ⌈0,75·n⌉ : il est ≤ seuil ssi au moins 0,75·n mesures le sont
  if (counts.goodCount >= rank) return "good";
  if (counts.goodCount + counts.needsImprovementCount >= rank) return "needs-improvement";
  return "poor";
}

/** Ramène une valeur dans l'intervalle de la classe donnée (bon : [0, s1] ; à améliorer : ]s1, s2] ; mauvais : ]s2, ∞[). */
export function clampToRating(metric: VitalMetric, value: number, rating: VitalRating): number {
  const [good, poor] = VITAL_THRESHOLDS[metric];
  const v = Number.isFinite(value) ? Math.max(0, value) : 0;
  if (rating === "good") return Math.min(v, good);
  if (rating === "needs-improvement") return Math.min(Math.max(v, justAbove(good)), poor);
  return Math.max(v, justAbove(poor));
}

/** Pas de Robbins-Monro (une seule mesure) : nouvelle estimation brute, avant encadrement. */
export function stepP75(metric: VitalMetric, previous: number, samplesAfter: number, value: number): number {
  if (samplesAfter <= 1 || !Number.isFinite(previous)) return value;
  const eps = LOG_OFFSET[metric];
  const u = Math.log(Math.max(0, previous) + eps);
  const x = Math.log(Math.max(0, value) + eps);
  const step = P75_STEP_SCALE / Math.pow(samplesAfter, P75_STEP_DECAY);
  const next = u + step * ((x > u ? 1 : 0) - 0.25);
  return Math.max(0, Math.exp(next) - eps);
}

const RATING_FIELD: Readonly<Record<VitalRating, keyof Omit<VitalCounts, "samples">>> = {
  good: "goodCount",
  "needs-improvement": "needsImprovementCount",
  poor: "poorCount",
};

/** Champ du compteur à incrémenter pour une mesure. */
export const ratingCounter = (metric: VitalMetric, value: number): keyof Omit<VitalCounts, "samples"> => RATING_FIELD[rateVital(metric, value)];

/** Ajoute UNE mesure à une case (null = case encore vide) : compteurs exacts + p75 estimé puis encadré. */
export function applySample(metric: VitalMetric, cell: VitalCell | null, value: number): VitalCell {
  const base: VitalCell = cell ?? { p75: value, samples: 0, goodCount: 0, needsImprovementCount: 0, poorCount: 0 };
  const field = ratingCounter(metric, value);
  const next: VitalCell = { ...base, samples: base.samples + 1, [field]: base[field] + 1 };
  const raw = base.samples === 0 ? value : stepP75(metric, base.p75, next.samples, value);
  const rating = p75RatingFromCounts(next);
  next.p75 = rating ? clampToRating(metric, raw, rating) : raw;
  return next;
}

// ── Agrégation sur une période (lecture) ─────────────────────

/** Somme d'une ou plusieurs cases : compteurs + Σ(p75 × mesures) pour la moyenne pondérée. */
export interface VitalAggregate extends VitalCounts {
  p75WeightedSum: number;
}

export const emptyAggregate = (): VitalAggregate => ({ samples: 0, goodCount: 0, needsImprovementCount: 0, poorCount: 0, p75WeightedSum: 0 });

/** Ajoute une case journalière (ou un agrégat déjà sommé) à un agrégat, sans le muter. */
export function addToAggregate(agg: VitalAggregate, cell: VitalCell | VitalAggregate): VitalAggregate {
  const weighted = "p75WeightedSum" in cell ? cell.p75WeightedSum : cell.p75 * cell.samples;
  return {
    samples: agg.samples + cell.samples,
    goodCount: agg.goodCount + cell.goodCount,
    needsImprovementCount: agg.needsImprovementCount + cell.needsImprovementCount,
    poorCount: agg.poorCount + cell.poorCount,
    p75WeightedSum: agg.p75WeightedSum + weighted,
  };
}

export interface FinalizedVital {
  p75: number | null;
  rating: VitalRating | null;
  samples: number;
  good: number;
  needsImprovement: number;
  poor: number;
  /** Part des mesures « bonnes » (0..1) ; null sans mesure. */
  goodShare: number | null;
}

/** p75 de période = moyenne des p75 journaliers pondérée par les mesures, encadrée par les compteurs sommés. */
export function finalizeAggregate(metric: VitalMetric, agg: VitalAggregate): FinalizedVital {
  const rating = p75RatingFromCounts(agg);
  const total = agg.goodCount + agg.needsImprovementCount + agg.poorCount;
  if (agg.samples <= 0 || !rating || total <= 0) {
    return { p75: null, rating: null, samples: 0, good: 0, needsImprovement: 0, poor: 0, goodShare: null };
  }
  const p75 = clampToRating(metric, agg.p75WeightedSum / agg.samples, rating);
  return {
    p75,
    rating,
    samples: agg.samples,
    good: agg.goodCount,
    needsImprovement: agg.needsImprovementCount,
    poor: agg.poorCount,
    goodShare: agg.goodCount / total,
  };
}
