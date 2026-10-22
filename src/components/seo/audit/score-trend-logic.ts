/** Logique pure de la courbe d'évolution du score de santé. */
import type { TrendSeries } from "@/lib/seo/types";
import { formatScore as formatGaugeScore } from "./health-gauge-logic";
import type { ScorePointView } from "./types";

export const SCORE_SERIES_ID = "health-score";
export const SCORE_SERIES_LABEL = "Score de santé";
export const SCORE_TREND_EMPTY = "Lancez au moins deux audits pour voir l'évolution.";

/** Points exploitables : score connu et fini, date valide. Triés par date croissante. */
export function usableScorePoints(points: readonly ScorePointView[]): ScorePointView[] {
  return points
    .filter((p) => typeof p.score === "number" && Number.isFinite(p.score) && !Number.isNaN(new Date(p.date).getTime()))
    .slice()
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
}

/**
 * Convertit les points en une série « Score de santé ». Le graphique du kit travaille au jour (AAAA-MM-JJ, en UTC) :
 * si deux audits tombent le même jour, le plus récent l'emporte. Les scores null sont ignorés (aucun trou tracé).
 */
export function toScoreSeries(points: readonly ScorePointView[]): TrendSeries[] {
  const parJour = new Map<string, number>();
  for (const p of usableScorePoints(points)) {
    parJour.set(new Date(p.date).toISOString().slice(0, 10), p.score as number);
  }
  const pts = [...parJour.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, value]) => ({ date, value }));
  return [{ id: SCORE_SERIES_ID, label: SCORE_SERIES_LABEL, points: pts }];
}

/** Il faut au moins deux jours distincts avec un score pour tracer une évolution. */
export function hasEnoughScorePoints(points: readonly ScorePointView[]): boolean {
  return (toScoreSeries(points)[0]?.points.length ?? 0) >= 2;
}

/** Valeur affichée sur l'axe et dans l'infobulle : comme la jauge (une décimale seulement si le score n'est pas entier). */
export function formatScore(v: number): string {
  return formatGaugeScore(v);
}
