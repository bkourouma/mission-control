/** Formats et logique pure de l'écran Concurrents (testés dans format.test.ts). */
import { DASH, formatDecimal, formatDelta, formatSignedNumber, pointsUnit } from "@/components/seo/ui/format";
import type { ComparisonReport, VariationKind, VariationRow, VisibilitySeries } from "@/lib/seo/competitors-types";
import { hasStraddlingComparison } from "@/lib/seo/rank-method";
import type { TrendSeries } from "@/lib/seo/types";

/** Visibilité (déjà en pourcentage 0..100) : « 12,3 % ». */
export function formatVisibility(pct: number | null | undefined): string {
  const s = formatDecimal(pct, 1);
  return s === DASH ? DASH : `${s} %`;
}

/** Écart entre deux valeurs, null si l'une manque. */
export function diff(current: number | null | undefined, previous: number | null | undefined): number | null {
  if (typeof current !== "number" || typeof previous !== "number") return null;
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return null;
  return current - previous;
}

/**
 * Places gagnées sur la position moyenne (précédente − courante, 1 décimale), comme la colonne « Position moy. » de l'écran Positions
 * (`averagePositionPlaces`) : positif = la position a diminué = amélioration (« en hausse »). null si l'une des deux moyennes manque.
 */
export function positionGain(current: number | null | undefined, previous: number | null | undefined): number | null {
  const d = diff(previous, current);
  return d === null ? null : Math.round(d * 10) / 10;
}

/** Variation de visibilité en points : « +1,2 pt », « −3,4 pts ». */
export function formatPointsChange(delta: number | null | undefined): string {
  return formatDelta(delta, 1, pointsUnit(delta));
}

/** Variation de position d'un mot-clé (positions gagnées +, perdues −) : « +3 », « −2 », « 0 ». */
export function formatRankChange(change: number | null | undefined): string {
  return formatSignedNumber(change, 0);
}

export const VARIATION_FILTERS = ["all", "gained", "lost", "up", "down", "same"] as const;
export type VariationFilter = (typeof VARIATION_FILTERS)[number];

/** Filtre des variations : « all » garde tout. */
export function filterVariations(rows: VariationRow[], filter: VariationFilter): VariationRow[] {
  return filter === "all" ? rows : rows.filter((r) => r.kind === filter);
}

/** Libellé court de l'état d'un mot-clé (jamais la couleur seule). */
export const KIND_SYMBOL: Record<VariationKind, string> = { gained: "Gagné", lost: "Perdu", up: "Hausse", down: "Baisse", same: "Stable" };

/** Domaines choisis par défaut pour la courbe : les `n` concurrents de plus forte visibilité récente (site exclu). */
export function topCompetitorDomains(series: VisibilitySeries[], n = 3): string[] {
  const latest = (s: VisibilitySeries): number => {
    for (let i = s.points.length - 1; i >= 0; i--) {
      const v = s.points[i].value;
      if (typeof v === "number" && Number.isFinite(v)) return v;
    }
    return -1;
  };
  return series
    .filter((s) => !s.isSite)
    .sort((a, b) => latest(b) - latest(a) || a.domain.localeCompare(b.domain, "fr"))
    .slice(0, n)
    .map((s) => s.domain);
}

/** Séries du graphique : le site d'abord, puis les concurrents choisis (3 au plus) ; les points sans valeur sont écartés. */
export function toTrendSeries(series: VisibilitySeries[], selected: string[]): TrendSeries[] {
  const picked = new Set(selected.slice(0, 3));
  const chosen = [...series.filter((s) => s.isSite), ...series.filter((s) => !s.isSite && picked.has(s.domain))].slice(0, 4);
  return chosen.map((s) => ({
    id: s.domain,
    label: s.isSite ? `${s.domain} (votre site)` : s.domain,
    points: s.points.flatMap((p) => (typeof p.value === "number" && Number.isFinite(p.value) ? [{ date: p.week, value: p.value }] : [])),
  }));
}

/** Note affichée quand les relevés sont réduits au top 20. */
export const DEPTH_NOTE = "Comparaison limitée au top 20 : les relevés anciens sont réduits, les positions au-delà ne sont pas connues.";

/** « occupé par 2 concurrents sur 4 » ; « occupants des concurrents : n/d » si les relevés n'ont pas enregistré les occupants. */
export function competitorsSentence(competitors: number | null, total: number): string {
  if (competitors === null) return "occupants des concurrents : n/d";
  if (competitors === 0) return "aucun concurrent suivi ne l'occupe";
  return `occupé par ${competitors} concurrent${competitors > 1 ? "s" : ""} sur ${total}`;
}

/** Comparaison : écart avec la semaine précédente, ou courbe de visibilité, à cheval sur la rupture de méthode des relevés. */
export function comparisonStraddlesRankBreak(report: Pick<ComparisonReport, "latestWeek" | "previousWeek" | "series">): boolean {
  const drawn = report.series.flatMap((s) => s.points.flatMap((p) => (p.value === null ? [] : [p.week]))).sort();
  return hasStraddlingComparison([
    [report.previousWeek, report.latestWeek],
    [drawn[0], drawn.at(-1)],
  ]);
}
