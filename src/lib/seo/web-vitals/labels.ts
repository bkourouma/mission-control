/**
 * Libellés français de l'écran « Vitesse réelle » — PUR (importable côté navigateur).
 */
import { VITAL_UNITS, type VitalDevice, type VitalMetric, type VitalRating } from "./metrics";

export const VITAL_METRIC_LABELS: Readonly<Record<VitalMetric, string>> = {
  LCP: "Affichage du contenu principal",
  INP: "Réactivité aux clics et à la saisie",
  CLS: "Stabilité de la mise en page",
  FCP: "Premier affichage",
  TTFB: "Réponse du serveur",
};

/** Phrase courte d'explication, pour une infobulle. */
export const VITAL_METRIC_HINTS: Readonly<Record<VitalMetric, string>> = {
  LCP: "Temps avant que le plus grand élément visible (image ou bloc de texte) soit affiché.",
  INP: "Délai entre une action du visiteur (clic, toucher, touche) et la réaction visible de la page.",
  CLS: "Mesure les déplacements inattendus du contenu pendant la visite (score sans unité).",
  FCP: "Temps avant que le premier texte ou la première image apparaisse.",
  TTFB: "Temps avant que le serveur commence à répondre.",
};

export const VITAL_DEVICE_LABELS: Readonly<Record<VitalDevice, string>> = {
  desktop: "Ordinateur",
  mobile: "Mobile",
  tablet: "Tablette",
};

export const VITAL_RATING_LABELS: Readonly<Record<VitalRating, string>> = {
  good: "Bon",
  "needs-improvement": "À améliorer",
  poor: "Mauvais",
};

export const OTHER_PAGES_LABEL = "Autres pages (au-delà du plafond quotidien)";

const fr1 = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });
const fr2 = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fr0 = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 });

/** « 2,4 s », « 180 ms », « 0,08 » ; « — » sans valeur. Espaces insécables de Intl conservés. */
export function formatVitalValue(metric: VitalMetric, value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  if (VITAL_UNITS[metric] === "score") return fr2.format(value);
  if (value >= 1000) return `${fr1.format(value / 1000)} s`;
  return `${fr0.format(value)} ms`;
}
