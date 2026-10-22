/**
 * Contrat de lecture PageSpeed (écrit par le volet vitesse, lu par les écrans) et seuils Core Web Vitals officiels de Google.
 * TypeScript pur : aucune dépendance serveur.
 */

export const SPEED_DEVICES = ["MOBILE", "DESKTOP"] as const;
export type SpeedDevice = (typeof SPEED_DEVICES)[number];

export const SPEED_DEVICE_LABELS: Record<SpeedDevice, string> = {
  MOBILE: "Mobile",
  DESKTOP: "Ordinateur",
};

/** Origine des données CrUX : la page elle-même, ou à défaut l'origine (le site entier). */
export type CruxScope = "URL" | "ORIGINE";

/** Données des vrais visiteurs de Chrome (CrUX). Chaque mesure peut manquer. */
export type CruxData = {
  lcpMs: number | null;
  inpMs: number | null;
  cls: number | null;
  scope: CruxScope;
};

/** Données de laboratoire (Lighthouse). */
export type LabData = {
  score: number | null; // 0-100
  lcpMs: number | null;
  cls: number | null;
  tbtMs: number | null;
};

/** Une recommandation de Google, déjà traduite en français. */
export type SpeedRecommendation = {
  id: string; // identifiant Lighthouse (« render-blocking-resources »)
  title: string;
  description: string;
  estimatedGain: { ms: number | null; bytes: number | null }; // gain estimé, null si Google n'en donne pas
};

/** Une mesure d'une page, pour un appareil et un jour. */
export type PageSpeedReading = {
  url: string;
  device: SpeedDevice;
  date: string; // AAAA-MM-JJ
  crux: CruxData | null; // null : pas assez de visiteurs pour que Google publie des données
  lab: LabData | null; // null : mesure en échec
  recommendations: SpeedRecommendation[];
  error: string | null; // message en français, sans clé
};

/** Vue d'ensemble : l'accueil sur les deux appareils, puis les autres pages mesurées. */
export type SpeedOverview = {
  home: { mobile: PageSpeedReading | null; desktop: PageSpeedReading | null };
  pages: PageSpeedReading[];
};

export const VITAL_METRICS = ["lcp", "inp", "cls", "tbt", "labScore"] as const;
export type VitalMetric = (typeof VITAL_METRICS)[number];

export const VITAL_LABELS: Record<VitalMetric, string> = {
  lcp: "LCP (affichage du contenu principal)",
  inp: "INP (réactivité)",
  cls: "CLS (stabilité visuelle)",
  tbt: "TBT (temps de blocage total)",
  labScore: "Note de performance",
};

/**
 * Seuils officiels de Google (web.dev). Pour lcp, inp, cls et tbt : ≤ good = bon, > poor = mauvais, entre les deux = à améliorer.
 * Le TBT n'est pas un Core Web Vital : seuils de Lighthouse (200 / 600 ms). Pour la note labo (0-100, plus haut = mieux) :
 * ≥ good = bon, < poor = mauvais.
 */
export const VITAL_THRESHOLDS: Record<VitalMetric, { good: number; poor: number }> = {
  lcp: { good: 2500, poor: 4000 }, // ms
  inp: { good: 200, poor: 500 }, // ms
  cls: { good: 0.1, poor: 0.25 },
  tbt: { good: 200, poor: 600 }, // ms
  labScore: { good: 90, poor: 50 },
};

export type VitalRating = "good" | "needs-improvement" | "poor";

export const VITAL_RATING_LABELS: Record<VitalRating, string> = {
  good: "Bon",
  "needs-improvement": "À améliorer",
  poor: "Mauvais",
};

export function rateVital(metric: VitalMetric, value: number): VitalRating {
  const { good, poor } = VITAL_THRESHOLDS[metric];
  if (metric === "labScore") {
    if (value >= good) return "good";
    if (value < poor) return "poor";
    return "needs-improvement";
  }
  if (value <= good) return "good";
  if (value > poor) return "poor";
  return "needs-improvement";
}
