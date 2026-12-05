/**
 * Détection d'anomalie du trafic Search Console : pour le dernier jour exploitable, compare les clics et les impressions au
 * même jour de semaine des 8 semaines précédentes (médiane + écart absolu médian, score robuste). Fonctions pures : aucun
 * import de Prisma, aucune lecture d'horloge. Les deux derniers jours de la série (incomplets chez Google) sont ignorés.
 */
import { shiftDays } from "@/lib/seo/period";
import type { AlertSeverity } from "./types";

export type AnomalyMetric = "clicks" | "impressions";
export type AnomalyDirection = "hausse" | "baisse";

export interface DailyPoint {
  /** AAAA-MM-JJ. */
  date: string;
  clicks: number;
  impressions: number;
}

export interface AnomalyFinding {
  metric: AnomalyMetric;
  /** Jour évalué (AAAA-MM-JJ). */
  day: string;
  /** Jour de semaine en toutes lettres (« mardi »). */
  weekday: string;
  value: number;
  /** Valeur habituelle : médiane des mêmes jours de semaine de référence. */
  median: number;
  /** Score robuste (signé). */
  z: number;
  /** Écart relatif signé à la médiane, en pourcentage (ex. -62,4). */
  pctChange: number;
  direction: AnomalyDirection;
}

/** Nombre de semaines de référence regardées. */
export const REFERENCE_WEEKS = 8;
/** Semaines de référence présentes au minimum pour rendre un verdict. */
export const MIN_REFERENCE_WEEKS = 6;
/** Nombre de jours les plus récents de la série ignorés (données incomplètes chez Google). */
export const IGNORED_RECENT_DAYS = 2;
/** Volume minimal habituel (médiane) sous lequel on ne juge pas. */
export const MIN_MEDIAN_CLICKS = 20;
export const MIN_MEDIAN_IMPRESSIONS = 200;
/** Seuil du score robuste (valeur absolue) et de l'écart relatif (en %). */
export const Z_THRESHOLD = 3.5;
export const MIN_RELATIVE_CHANGE_PCT = 30;
/** Baisse de clics (en %) à partir de laquelle l'alerte est critique. */
export const CRITICAL_CLICKS_DROP_PCT = 60;

const WEEKDAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"] as const;
const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"] as const;

/** Jour de semaine en toutes lettres d'une date AAAA-MM-JJ. */
export function weekdayName(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

/** « 2 décembre » (1er du mois : « 1er décembre »). */
export function dayLabel(date: string): string {
  const [, m, d] = date.split("-").map(Number);
  return `${d === 1 ? "1er" : d} ${MONTHS[m - 1]}`;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Jour évalué : le plus récent jour présent dont la date est au plus (date la plus récente − 2 jours). */
export function evaluatedDay(series: readonly DailyPoint[]): string | null {
  if (series.length === 0) return null;
  let latest = series[0].date;
  for (const p of series) if (p.date > latest) latest = p.date;
  const limit = shiftDays(latest, -IGNORED_RECENT_DAYS);
  let best: string | null = null;
  for (const p of series) if (p.date <= limit && (best === null || p.date > best)) best = p.date;
  return best;
}

function judge(metric: AnomalyMetric, day: string, byDate: Map<string, number>, minMedian: number): AnomalyFinding | null {
  const value = byDate.get(day);
  if (value === undefined) return null;
  const refs: number[] = [];
  for (let k = 1; k <= REFERENCE_WEEKS; k++) {
    const v = byDate.get(shiftDays(day, -7 * k));
    if (v !== undefined) refs.push(v);
  }
  if (refs.length < MIN_REFERENCE_WEEKS) return null;
  const med = median(refs);
  if (med < minMedian) return null;
  const mad = median(refs.map((v) => Math.abs(v - med)));
  const denominator = Math.max(1.4826 * mad, 0.1 * med, 1);
  const z = (value - med) / denominator;
  const pctChange = ((value - med) / med) * 100;
  if (Math.abs(z) < Z_THRESHOLD || Math.abs(pctChange) < MIN_RELATIVE_CHANGE_PCT) return null;
  return { metric, day, weekday: weekdayName(day), value, median: med, z, pctChange, direction: value > med ? "hausse" : "baisse" };
}

/** Anomalies du jour évalué : une entrée par métrique (clics, impressions) réellement anormale ; tableau vide sinon. */
export function detectTrafficAnomalies(series: readonly DailyPoint[]): AnomalyFinding[] {
  const day = evaluatedDay(series);
  if (!day) return [];
  const clicks = new Map(series.map((p) => [p.date, p.clicks]));
  const impressions = new Map(series.map((p) => [p.date, p.impressions]));
  return [judge("clicks", day, clicks, MIN_MEDIAN_CLICKS), judge("impressions", day, impressions, MIN_MEDIAN_IMPRESSIONS)].filter((f): f is AnomalyFinding => f !== null);
}

/** « 62 % de clics en moins qu'un mardi habituel ». */
export function anomalyExplanation(f: AnomalyFinding): string {
  const pct = Math.round(Math.abs(f.pctChange));
  const what = f.metric === "clicks" ? "de clics" : "d'impressions";
  return `${pct} % ${what} en ${f.direction === "baisse" ? "moins" : "plus"} qu'un ${f.weekday} habituel`;
}

/** Titre d'alerte court : « Variation inhabituelle du trafic : 62 % de clics en moins qu'un mardi habituel (2 décembre) ». */
export function anomalyTitle(f: AnomalyFinding): string {
  return `Variation inhabituelle du trafic : ${anomalyExplanation(f)} (${dayLabel(f.day)})`;
}

/** Baisse : à surveiller (critique si les clics chutent d'au moins 60 %) ; hausse : information. */
export function anomalySeverity(f: AnomalyFinding): AlertSeverity {
  if (f.direction === "hausse") return "info";
  return f.metric === "clicks" && f.pctChange <= -CRITICAL_CLICKS_DROP_PCT ? "critical" : "warning";
}
