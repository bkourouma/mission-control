/**
 * « Vitesse réelle chez les visiteurs » (Web Vitals de terrain) — référentiel PUR : métriques, appareils, seuils, bornes.
 * Importable côté navigateur ET côté serveur (aucun accès à la base ni à l'environnement).
 *
 * Seuils officiels (bon ≤ premier seuil < à améliorer ≤ second seuil < mauvais), vérifiés le 2026-12-05 :
 *  - Google, « Web Vitals » : https://web.dev/articles/vitals (LCP 2,5 s / 4 s ; INP 200 ms / 500 ms ; CLS 0,1 / 0,25) ;
 *  - https://web.dev/articles/fcp (FCP 1,8 s / 3 s) et https://web.dev/articles/ttfb (TTFB 0,8 s / 1,8 s) ;
 *  - mêmes valeurs dans la bibliothèque de référence `web-vitals` (constantes LCPThresholds, INPThresholds, CLSThresholds,
 *    FCPThresholds, TTFBThresholds = [bon, mauvais]).
 * Une valeur ÉGALE au premier seuil est « bonne », une valeur égale au second est « à améliorer » (le seuil est inclus).
 */

export const VITAL_METRICS = ["LCP", "INP", "CLS", "FCP", "TTFB"] as const;
export type VitalMetric = (typeof VITAL_METRICS)[number];

export const VITAL_DEVICES = ["desktop", "mobile", "tablet"] as const;
export type VitalDevice = (typeof VITAL_DEVICES)[number];

export const VITAL_RATINGS = ["good", "needs-improvement", "poor"] as const;
export type VitalRating = (typeof VITAL_RATINGS)[number];

/** [bon jusqu'à (inclus), à améliorer jusqu'à (inclus)] : millisecondes, sauf CLS (score sans unité). */
export const VITAL_THRESHOLDS: Readonly<Record<VitalMetric, readonly [number, number]>> = {
  LCP: [2500, 4000],
  INP: [200, 500],
  CLS: [0.1, 0.25],
  FCP: [1800, 3000],
  TTFB: [800, 1800],
};

/**
 * Bornes acceptées par le point d'entrée public (au-delà, la mesure est refusée : valeur aberrante ou forgée).
 * Millisecondes pour LCP, FCP, TTFB (2 minutes) et INP (1 minute) ; CLS sans unité (10 : bien au-delà de tout cas réel,
 * le seuil « mauvais » est 0,25). Le script public/mc-vitals.js filtre avec les MÊMES bornes avant l'envoi.
 */
export const VITAL_BOUNDS: Readonly<Record<VitalMetric, number>> = {
  LCP: 120_000,
  INP: 60_000,
  CLS: 10,
  FCP: 120_000,
  TTFB: 120_000,
};

/** Unité d'affichage : millisecondes ou score sans unité. */
export const VITAL_UNITS: Readonly<Record<VitalMetric, "ms" | "score">> = {
  LCP: "ms",
  INP: "ms",
  CLS: "score",
  FCP: "ms",
  TTFB: "ms",
};

export const isVitalMetric = (v: unknown): v is VitalMetric => typeof v === "string" && (VITAL_METRICS as readonly string[]).includes(v);
export const isVitalDevice = (v: unknown): v is VitalDevice => typeof v === "string" && (VITAL_DEVICES as readonly string[]).includes(v);

/** Classe une mesure : bon (≤ premier seuil), à améliorer (≤ second seuil), mauvais (au-delà). */
export function rateVital(metric: VitalMetric, value: number): VitalRating {
  const [good, poor] = VITAL_THRESHOLDS[metric];
  if (value <= good) return "good";
  if (value <= poor) return "needs-improvement";
  return "poor";
}

/** Vrai si la valeur est un nombre fini dans [0, borne] pour cette métrique. */
export function isVitalValueInBounds(metric: VitalMetric, value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= VITAL_BOUNDS[metric];
}
