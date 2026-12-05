/**
 * Détection d'anomalie du trafic Search Console : pour le jour évalué, compare les clics et les impressions au même jour de
 * semaine des 8 semaines précédentes (médiane + écart absolu médian, score robuste). Fonctions pures : aucun import de
 * Prisma, aucune lecture d'horloge.
 *
 * Jour évalué : le dernier jour publié par Google ET importé pour le site (voir `lastJudgeableDay`), sans nouveau décalage :
 * l'import ne lit que les données définitives de Google, un jour présent est donc complet. Google ne renvoie AUCUNE ligne
 * pour un jour sans clic ni impression : un jour absent, compris entre le premier jour importé et le jour évalué, vaut donc
 * 0 clic et 0 impression (une chute totale du trafic est jugée, pas masquée par le jour précédent).
 */
import { GSC_LAG_DAYS, shiftDays, todayIso } from "@/lib/seo/period";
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
/**
 * Un jour absent après le dernier jour présent n'est compté à zéro que si des imports réussis l'ont demandé à Google au
 * moins ce nombre de jours après lui (heure de Los Angeles) : le délai normal de publication (GSC_LAG_DAYS) plus un jour.
 */
export const ZERO_CONFIRM_LAG_DAYS = GSC_LAG_DAYS + 1;
/**
 * Nombre d'imports réussis distincts qui doivent confirmer un jour absent (chacun l'ayant demandé au moins
 * ZERO_CONFIRM_LAG_DAYS jours après lui). Avec l'import quotidien (4 derniers jours relus), une chute totale du trafic est
 * donc jugée environ 4 jours après les faits.
 */
export const MIN_CONFIRMING_IMPORTS = 2;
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

/** Bornes de la série : ce qui est connu du site. */
export interface SeriesBounds {
  /** Premier jour importé du site : avant lui, un jour absent est inconnu (pas zéro). Défaut : le plus ancien jour de la série. */
  firstDay?: string | null;
  /** Jour évalué (voir `lastJudgeableDay`). Défaut : le plus récent jour de la série. */
  lastDay?: string | null;
  /**
   * Premier jour réellement lu en base : avant lui, un jour absent n'a pas été lu (inconnu, pas zéro). Défaut : aucune
   * limite (la série contient tout l'historique utile).
   */
  readFrom?: string | null;
}

/** Jour évalué : `lastDay` s'il est donné, sinon le plus récent jour présent ; null sans aucun jour importé. */
export function evaluatedDay(series: readonly DailyPoint[], lastDay?: string | null): string | null {
  if (series.length === 0) return null;
  if (lastDay) return lastDay;
  let latest = series[0].date;
  for (const p of series) if (p.date > latest) latest = p.date;
  return latest;
}

/** Import Search Console réussi du site : plage demandée à Google et début de l'import. */
export interface GscImportRun {
  rangeFrom: string | null;
  rangeTo: string | null;
  startedAt: Date;
}

/**
 * Dernier jour jugeable du site :
 *  - le plus récent jour présent (`latestPresent`) : Google l'a publié et l'import l'a écrit en entier ;
 *  - au-delà, jour après jour, tant que ce jour (1) a été demandé à Google par au moins MIN_CONFIRMING_IMPORTS imports
 *    RÉUSSIS du site, chacun lancé au moins ZERO_CONFIRM_LAG_DAYS jours après lui (heure de Los Angeles), et (2) est déjà
 *    publié pour un autre site (`publishedElsewhere` : plus récent jour présent chez les autres sites). Google l'avait donc
 *    publié et n'a rien renvoyé pour ce site, deux fois : le jour vaut zéro. Sans ces preuves (retard de publication chez
 *    Google, imports pas encore passés, site unique), on s'arrête au dernier jour présent : un jour pas encore publié n'est
 *    jamais jugé. Délai d'une chute à zéro : environ 4 jours.
 * Null quand aucun jour n'est importé.
 */
export function lastJudgeableDay(latestPresent: string | null, runs: readonly GscImportRun[], publishedElsewhere: string | null): string | null {
  if (!latestPresent) return null;
  if (!publishedElsewhere || publishedElsewhere <= latestPresent) return latestPresent;
  const spans: { from: string; to: string }[] = [];
  for (const r of runs) {
    if (!r.rangeFrom || !r.rangeTo) continue;
    const confirmed = shiftDays(todayIso(r.startedAt, "America/Los_Angeles"), -ZERO_CONFIRM_LAG_DAYS);
    const to = r.rangeTo < confirmed ? r.rangeTo : confirmed;
    if (to >= r.rangeFrom) spans.push({ from: r.rangeFrom, to });
  }
  let last = latestPresent;
  for (;;) {
    const next = shiftDays(last, 1);
    if (next > publishedElsewhere) break;
    let confirmations = 0;
    for (const s of spans) if (s.from <= next && next <= s.to) confirmations++;
    if (confirmations < MIN_CONFIRMING_IMPORTS) break;
    last = next;
  }
  return last;
}

function judge(metric: AnomalyMetric, day: string, byDate: Map<string, number>, minMedian: number, zeroFrom: string): AnomalyFinding | null {
  // Jour absent mais lu et compris entre le premier jour importé et le jour évalué : Google n'a renvoyé aucune ligne, il vaut 0.
  const at = (d: string): number | undefined => byDate.get(d) ?? (d >= zeroFrom && d <= day ? 0 : undefined);
  const value = at(day);
  if (value === undefined) return null;
  const refs: number[] = [];
  for (let k = 1; k <= REFERENCE_WEEKS; k++) {
    const v = at(shiftDays(day, -7 * k));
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

/**
 * Anomalies du jour évalué : une entrée par métrique (clics, impressions) réellement anormale ; tableau vide sinon.
 * Sans bornes : du plus ancien au plus récent jour de la série.
 */
export function detectTrafficAnomalies(series: readonly DailyPoint[], bounds: SeriesBounds = {}): AnomalyFinding[] {
  const day = evaluatedDay(series, bounds.lastDay);
  if (!day) return [];
  let first = bounds.firstDay ?? series[0].date;
  if (!bounds.firstDay) for (const p of series) if (p.date < first) first = p.date;
  if (day < first) return [];
  // Un jour absent ne vaut 0 que s'il est à la fois importé (après le premier jour) et lu (dans la fenêtre lue).
  const zeroFrom = bounds.readFrom && bounds.readFrom > first ? bounds.readFrom : first;
  const clicks = new Map(series.map((p) => [p.date, p.clicks]));
  const impressions = new Map(series.map((p) => [p.date, p.impressions]));
  return [judge("clicks", day, clicks, MIN_MEDIAN_CLICKS, zeroFrom), judge("impressions", day, impressions, MIN_MEDIAN_IMPRESSIONS, zeroFrom)].filter(
    (f): f is AnomalyFinding => f !== null,
  );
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
