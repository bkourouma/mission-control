/**
 * Maquettes typées du kit Vitesse : pour les tests et pour développer les écrans sans appeler Google.
 */
import type { PageSpeedReading, SpeedOverview, SpeedRecommendation } from "@/lib/seo/audit/types-speed";

export const RECOMMENDATIONS_FIXTURE: SpeedRecommendation[] = [
  {
    id: "uses-optimized-images",
    title: "Compresser les images",
    description: "Des images plus légères se chargent plus vite et consomment moins de données mobiles.",
    estimatedGain: { ms: null, bytes: 348_160 },
  },
  {
    id: "render-blocking-resources",
    title: "Éliminer les ressources qui bloquent le rendu",
    description:
      "Des ressources bloquent le premier affichage de votre page. Envisagez de diffuser en ligne les éléments JavaScript et CSS essentiels et de différer tous les autres scripts et styles non essentiels afin que la page s'affiche plus rapidement pour vos visiteurs.",
    estimatedGain: { ms: 1200, bytes: null },
  },
  {
    id: "unused-javascript",
    title: "Réduire le JavaScript inutilisé",
    description: "Supprimez le code JavaScript qui n'est pas utilisé pour réduire la consommation de données.",
    estimatedGain: { ms: 450, bytes: 120_000 },
  },
  {
    id: "dom-size",
    title: "Éviter une taille excessive du DOM",
    description: "Une page très grosse ralentit l'affichage et la réactivité.",
    estimatedGain: { ms: null, bytes: null },
  },
];

const base = { date: "2026-10-20", error: null, recommendations: RECOMMENDATIONS_FIXTURE } as const;

/** Page rapide : tout est bon. */
export const READING_GOOD: PageSpeedReading = {
  ...base,
  url: "https://exemple.test/",
  device: "MOBILE",
  crux: { lcpMs: 2100, inpMs: 150, cls: 0.05, scope: "URL" },
  lab: { score: 96, lcpMs: 1800, cls: 0.02, tbtMs: 90 },
  recommendations: [],
};

/** Page moyenne : au moins une mesure à améliorer. */
export const READING_NEEDS_IMPROVEMENT: PageSpeedReading = {
  ...base,
  url: "https://exemple.test/services",
  device: "MOBILE",
  crux: { lcpMs: 3200, inpMs: 180, cls: 0.08, scope: "URL" },
  lab: { score: 72, lcpMs: 3400, cls: 0.09, tbtMs: 350 },
};

/** Page lente : mesures mauvaises. */
export const READING_POOR: PageSpeedReading = {
  ...base,
  url: "https://exemple.test/blog/article-lourd?page=2",
  device: "MOBILE",
  crux: { lcpMs: 5600, inpMs: 620, cls: 0.31, scope: "URL" },
  lab: { score: 31, lcpMs: 6100, cls: 0.35, tbtMs: 1400 },
};

/** Pas assez de visiteurs de Chrome : aucune donnée CrUX. */
export const READING_NO_CRUX: PageSpeedReading = {
  ...base,
  url: "https://exemple.test/contact",
  device: "MOBILE",
  crux: null,
  lab: { score: 88, lcpMs: 2300, cls: 0, tbtMs: 120 },
};

/** Données CrUX de l'origine (site entier) faute de visiteurs sur la page. */
export const READING_ORIGIN_SCOPE: PageSpeedReading = {
  ...base,
  url: "https://exemple.test/nouveau",
  device: "DESKTOP",
  crux: { lcpMs: 2600, inpMs: 90, cls: 0.12, scope: "ORIGINE" },
  lab: { score: 90, lcpMs: 1200, cls: 0.1, tbtMs: 200 },
};

/** Mesure en échec. */
export const READING_ERROR: PageSpeedReading = {
  ...base,
  url: "https://exemple.test/erreur",
  device: "MOBILE",
  crux: null,
  lab: null,
  recommendations: [],
  error: "Google n'a pas pu mesurer cette page : elle n'a pas répondu à temps.",
};

export const READINGS_FIXTURE: PageSpeedReading[] = [
  READING_GOOD,
  READING_NEEDS_IMPROVEMENT,
  READING_POOR,
  READING_NO_CRUX,
  READING_ORIGIN_SCOPE,
  READING_ERROR,
];

export const OVERVIEW_FIXTURE: SpeedOverview = {
  home: { mobile: READING_GOOD, desktop: { ...READING_GOOD, device: "DESKTOP" } },
  pages: [READING_NEEDS_IMPROVEMENT, READING_POOR, READING_NO_CRUX, READING_ORIGIN_SCOPE, READING_ERROR],
};
