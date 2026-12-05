/**
 * Vue d'ensemble Search Console coupée à son dernier jour importé : logique PURE (aucun accès base).
 *
 * Quand l'import Search Console est arrêté depuis longtemps alors que les autres sources sont à jour, la période affichée garde
 * sa fin théorique. Les jours après le dernier jour importé ne sont pas de vrais zéros : on les retire des courbes, et on retire
 * la période précédente et les variations (la période courante est incomplète, la comparer serait faux).
 */
import type { GscMetricDelta, GscMetricKey, GscOverview, GscTrendSeries } from "@/lib/seo/gsc-queries-types";
import type { IsoDate } from "@/lib/seo/types";

function cutSeries(series: GscTrendSeries, lastDay: IsoDate): GscTrendSeries {
  const { previous: _previous, ...rest } = series;
  void _previous;
  return { ...rest, points: series.points.filter((p) => p.date <= lastDay) };
}

/**
 * Retire les points de série après `lastDay`, les séries de la période précédente et les variations (`previous` et `change` à
 * null sur chaque total). Les totaux courants sont inchangés : les jours absents n'y comptaient déjà pas.
 */
export function cutGscOverview(overview: GscOverview, lastDay: IsoDate): GscOverview {
  const keys = Object.keys(overview.series) as GscMetricKey[];
  const series = { ...overview.series };
  const totals = { ...overview.totals };
  for (const key of keys) {
    series[key] = cutSeries(overview.series[key], lastDay);
    const total: GscMetricDelta = overview.totals[key];
    totals[key] = { current: total.current, previous: null, change: null };
  }
  return { ...overview, series, totals };
}
