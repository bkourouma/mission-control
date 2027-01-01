/** Rupture de méthode des relevés de positions (module pur, serveur et écrans). */

/** Premier lundi relevé avec la nouvelle méthode ; le relevé du 21/12 a encore été fait avec l'ancienne. */
export const RANK_METHOD_BREAK_WEEK = "2026-12-28";

export const RANK_METHOD_MARKERS = [
  {
    date: RANK_METHOD_BREAK_WEEK,
    label: "Méthode modifiée : les relevés du 21/12 et d'avant ne sont pas directement comparables à ceux d'après",
  },
];

export const RANK_METHOD_WARNING =
  "Attention : les variations affichées comparent des relevés faits avec deux méthodes différentes. Les relevés du 21/12 et d'avant ne sont pas directement comparables à ceux d'après.";

type Week = string | null | undefined;

/** Vrai si la comparaison « avant → après » (semaines AAAA-MM-JJ) encadre la rupture. */
export function straddlesRankBreak(before: Week, after: Week): boolean {
  return !!before && !!after && before < RANK_METHOD_BREAK_WEEK && after >= RANK_METHOD_BREAK_WEEK;
}

/** Vrai si au moins une des comparaisons affichées encadre la rupture. */
export function hasStraddlingComparison(pairs: readonly (readonly [before: Week, after: Week])[]): boolean {
  return pairs.some(([before, after]) => straddlesRankBreak(before, after));
}

/** Vue d'ensemble : variation de chaque mot-clé, et période précédente tracée à côté de la période courante. */
export function overviewStraddlesRankBreak(
  view: {
    rows: readonly { week: Week; previousWeek?: Week }[];
    series: readonly { week: string }[];
    previousSeries: readonly { week: string }[];
  },
  compare: boolean,
): boolean {
  return (
    hasStraddlingComparison(view.rows.map((r) => [r.previousWeek, r.week])) ||
    (compare && straddlesRankBreak(view.previousSeries[0]?.week, view.series.at(-1)?.week))
  );
}

/** Paysage : indicateurs face à la période précédente, mouvements de mots-clés et variations à 7, 30 et 90 jours. */
export function landscapeStraddlesRankBreak(view: {
  week: Week;
  /** Semaine de référence de la période précédente, déduite de sa borne de fin ; null sans comparaison. */
  previousPeriodEnd: Week;
  topGains: readonly { week: string; previousWeek: Week }[];
  topLosses: readonly { week: string; previousWeek: Week }[];
  variations: readonly { referenceWeek: Week }[];
}): boolean {
  return hasStraddlingComparison([
    [view.previousPeriodEnd, view.week],
    ...[...view.topGains, ...view.topLosses].map((m) => [m.previousWeek, m.week] as const),
    ...view.variations.map((v) => [v.referenceWeek, view.week] as const),
  ]);
}
