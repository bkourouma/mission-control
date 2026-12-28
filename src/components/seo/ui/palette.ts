/**
 * Palette des graphiques SEO : les jetons --chart-1..4 de globals.css, lisibles et distinguables dans les deux thèmes.
 * Les composants lisent var(--seo-chart-N) ; cette classe doit être posée sur leur conteneur.
 * Réservée aux marques graphiques (traits, aplats, pastilles) : jamais à la couleur d'un texte.
 */
export const SEO_CHART_VARS =
  "[--seo-chart-1:var(--chart-1)] [--seo-chart-2:var(--chart-2)] [--seo-chart-3:var(--chart-3)] [--seo-chart-4:var(--chart-4)]";

/** Couleur d'une série par rang (0 à 3). */
export const seoChartColor = (index: number): string => `var(--seo-chart-${(index % 4) + 1})`;
