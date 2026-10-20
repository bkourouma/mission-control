/**
 * Palette des graphiques SEO. Le thème clair du projet n'a que des gris pour --chart-1..5 (illisibles pour
 * distinguer des courbes) : on pose donc des teintes saturées en clair, et on reprend --chart-1..4 en sombre.
 * Les composants lisent var(--seo-chart-N) ; cette classe doit être posée sur leur conteneur.
 */
export const SEO_CHART_VARS =
  "[--seo-chart-1:oklch(0.55_0.2_265)] [--seo-chart-2:oklch(0.58_0.15_150)] [--seo-chart-3:oklch(0.68_0.16_70)] [--seo-chart-4:oklch(0.58_0.22_330)] " +
  "dark:[--seo-chart-1:var(--chart-1)] dark:[--seo-chart-2:var(--chart-2)] dark:[--seo-chart-3:var(--chart-3)] dark:[--seo-chart-4:var(--chart-4)]";

/** Couleur d'une série par rang (0 à 3). */
export const seoChartColor = (index: number): string => `var(--seo-chart-${(index % 4) + 1})`;
