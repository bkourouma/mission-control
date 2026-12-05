/**
 * Logique pure de la vue « Historique » des concurrents (testée dans history-logic.test.ts) : métriques affichées, séries des
 * courbes, résumés pour lecteurs d'écran et texte du « premier relevé ». Aucune valeur inconnue n'est transformée en 0.
 */
import { formatCount } from "@/components/seo/ui/format";
import { monthLabel, type DomainHistory, type MonthlySnapshot, type SnapshotMetricKey } from "@/lib/seo/competitors-history-logic";
import type { TrendSeries } from "@/lib/seo/types";

export interface HistoryMetric {
  key: SnapshotMetricKey;
  label: string;
  /** Une phrase pour expliquer le terme à un lecteur non spécialiste. */
  help: string;
}

/** Les quatre courbes d'une carte. */
export const HISTORY_METRICS: ReadonlyArray<HistoryMetric> = [
  { key: "organicTraffic", label: "Trafic estimé", help: "Visites mensuelles que le site reçoit grâce à Google, estimées par DataForSEO." },
  { key: "keywordsCount", label: "Mots-clés classés", help: "Nombre de recherches pour lesquelles le site apparaît dans les 100 premiers résultats de Google." },
  { key: "top10", label: "Dans le top 10", help: "Nombre de recherches pour lesquelles le site apparaît sur la première page de Google (positions 1 à 10)." },
  { key: "referringDomains", label: "Domaines référents", help: "Nombre de sites différents qui font un lien vers celui-ci." },
];

export const HISTORY_ESTIMATE_NOTE = "Valeurs estimées par DataForSEO : elles donnent un ordre de grandeur et une direction, pas des chiffres exacts.";

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** `2026-10` → `2026-10-01` : le graphique attend une date complète. */
export const monthStart = (month: string): string => `${month}-01`;

/** Points d'une métrique, mois sans valeur écartés (jamais comptés comme 0). */
export function metricPoints(points: ReadonlyArray<MonthlySnapshot>, key: SnapshotMetricKey): Array<{ month: string; value: number }> {
  return points.flatMap((p) => (finite(p[key]) ? [{ month: p.month, value: p[key] as number }] : []));
}

/** Série du graphique pour une métrique ; vide si moins de deux mois ont une valeur. */
export function metricSeries(history: DomainHistory, metric: HistoryMetric): TrendSeries[] {
  const pts = metricPoints(history.points, metric.key);
  if (pts.length < 2) return [];
  return [{ id: metric.key, label: metric.label, points: pts.map((p) => ({ date: monthStart(p.month), value: p.value })) }];
}

/** Dernier mois ayant une valeur pour la métrique, ou null. */
export function latestValue(history: DomainHistory, key: SnapshotMetricKey): { month: string; value: number } | null {
  const pts = metricPoints(history.points, key);
  return pts.length > 0 ? pts[pts.length - 1] : null;
}

/** Texte pour lecteurs d'écran : valeurs de la première et de la dernière date, et sens du changement. */
export function metricSummary(history: DomainHistory, metric: HistoryMetric): string {
  const pts = metricPoints(history.points, metric.key);
  if (pts.length === 0) return `${metric.label} : aucune valeur relevée.`;
  if (pts.length === 1) return `${metric.label} : ${formatCount(pts[0].value)} en ${monthLabel(pts[0].month)}, un seul mois relevé.`;
  const first = pts[0];
  const last = pts[pts.length - 1];
  const sense = last.value > first.value ? "en hausse" : last.value < first.value ? "en baisse" : "stable";
  return `${metric.label} : de ${formatCount(first.value)} en ${monthLabel(first.month)} à ${formatCount(last.value)} en ${monthLabel(last.month)}, ${sense}, sur ${pts.length} mois.`;
}

/** « Premier relevé (octobre 2026) : les évolutions apparaîtront le mois prochain. » */
export function firstReadingText(history: DomainHistory): string | null {
  if (history.points.length !== 1) return null;
  return `Premier relevé (${monthLabel(history.points[0].month)}) : les évolutions apparaîtront le mois prochain.`;
}

/** Valeur d'une métrique d'un seul mois, formatée ; « — » si inconnue. */
export function formatMetric(value: number | null | undefined): string {
  return formatCount(value ?? null);
}
