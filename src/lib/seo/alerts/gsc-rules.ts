/**
 * Règles PURES des alertes fondées sur Search Console : calcul des semaines complètes, baisse de trafic et nouveaux
 * mots-clés dans le top 10. Aucun accès aux données ici (voir gsc-eval.ts).
 *
 * Une semaine Search Console est une semaine complète lundi → dimanche. La « dernière semaine complète disponible » est
 * celle dont le dimanche est au plus égal au dernier jour que Google peut avoir publié (jour courant à Los Angeles moins
 * GSC_LAG_DAYS, comme dans gsc-import.ts).
 */
import { GSC_LAG_DAYS, shiftDays, todayIso } from "@/lib/seo/period";
import type { IsoDate } from "@/lib/seo/types";
import type { AlertDetail, AlertSeverity, SiteAlertSettings } from "./types";

/** Nombre de semaines précédentes comparées pour la baisse de trafic. */
export const TRAFFIC_BASELINE_WEEKS = 4;
/** Nombre minimal de semaines précédentes avec des données pour évaluer la baisse de trafic. */
export const TRAFFIC_MIN_BASELINE_WEEKS = 2;
/** Plafond de lignes d'un message « nouveaux mots-clés » (limite du format de détail). */
export const NEW_KEYWORDS_MAX_ITEMS = 50;
/** Dernière position (incluse) du top 10. */
export const TOP_POSITION = 10;

export interface GscWeek {
  /** Lundi, AAAA-MM-JJ. */
  weekStart: IsoDate;
  /** Dimanche, AAAA-MM-JJ. */
  weekEnd: IsoDate;
}

/** Jour de la semaine d'un jour AAAA-MM-JJ : 0 = dimanche … 6 = samedi. */
function weekdayOf(day: IsoDate): number {
  return new Date(`${day}T00:00:00Z`).getUTCDay();
}

/** Dernier jour que Google peut avoir publié à l'instant `now`. */
export function lastGscDay(now: Date): IsoDate {
  return shiftDays(todayIso(now, "America/Los_Angeles"), -GSC_LAG_DAYS);
}

/** Semaine complète (lundi → dimanche) qui se termine le dimanche `sunday`. */
export function weekEndingOn(sunday: IsoDate): GscWeek {
  return { weekStart: shiftDays(sunday, -6), weekEnd: sunday };
}

/** Dernière semaine complète disponible : son dimanche est au plus égal au dernier jour publié par Google. */
export function lastCompleteGscWeek(now: Date): GscWeek {
  const last = lastGscDay(now);
  return weekEndingOn(shiftDays(last, -weekdayOf(last)));
}

/** Les `count` semaines complètes qui précèdent la semaine commençant le lundi `weekStart`, de la plus récente à la plus ancienne. */
export function previousWeeks(weekStart: IsoDate, count: number): GscWeek[] {
  const weeks: GscWeek[] = [];
  for (let i = 0; i < count; i++) weeks.push(weekEndingOn(shiftDays(weekStart, -7 * i - 1)));
  return weeks;
}

/** Premier jour lu pour évaluer la baisse de trafic (début de la plus ancienne semaine comparée). */
export function trafficWindowStart(weekStart: IsoDate): IsoDate {
  return shiftDays(weekStart, -7 * TRAFFIC_BASELINE_WEEKS);
}

// ── Baisse de trafic ─────────────────────────────────────────

export interface DayClicks {
  date: IsoDate;
  clicks: number;
}

export interface WeeklyClicks {
  /** Clics de la semaine évaluée. */
  current: number;
  /** Clics des semaines précédentes (de la plus récente à la plus ancienne) ; null = aucune donnée cette semaine-là. */
  previous: (number | null)[];
}

/** Regroupe des clics par jour en clics par semaine (semaine évaluée + 4 précédentes). */
export function bucketClicksByWeek(days: DayClicks[], weekStart: IsoDate): WeeklyClicks {
  const weeks = previousWeeks(weekStart, TRAFFIC_BASELINE_WEEKS);
  const current = weekEndingOn(shiftDays(weekStart, 6));
  const sums = new Map<string, number>();
  const inWeek = (d: IsoDate, w: GscWeek) => d >= w.weekStart && d <= w.weekEnd;
  let currentClicks = 0;
  for (const day of days) {
    if (inWeek(day.date, current)) {
      currentClicks += day.clicks;
      continue;
    }
    const w = weeks.find((x) => inWeek(day.date, x));
    if (w) sums.set(w.weekStart, (sums.get(w.weekStart) ?? 0) + day.clicks);
  }
  return { current: currentClicks, previous: weeks.map((w) => sums.get(w.weekStart) ?? null) };
}

export interface TrafficDrop {
  /** Moyenne arrondie des semaines précédentes. */
  before: number;
  /** Clics de la semaine évaluée. */
  after: number;
  /** Baisse en pourcentage, arrondie à l'entier. */
  dropPct: number;
  severity: AlertSeverity;
  /** Nombre de semaines précédentes retenues dans la moyenne. */
  weeksUsed: number;
}

const EPS = 1e-9;

/** Moyenne des semaines précédentes qui ont des données ; null s'il y en a moins de 2 (rien à évaluer). */
export function baselineAverage(previous: (number | null)[]): { average: number; weeksUsed: number } | null {
  const known = previous.filter((v): v is number => v !== null);
  if (known.length < TRAFFIC_MIN_BASELINE_WEEKS) return null;
  return { average: known.reduce((a, b) => a + b, 0) / known.length, weeksUsed: known.length };
}

/**
 * Baisse de trafic : alerte si la moyenne des semaines précédentes atteint `trafficMinClicks` et si la baisse atteint
 * `trafficDropPct` %. Gravité : critique à partir du double du seuil, sinon avertissement.
 */
export function evaluateTrafficDrop(weekly: WeeklyClicks, settings: Pick<SiteAlertSettings, "trafficDropPct" | "trafficMinClicks">): TrafficDrop | null {
  const base = baselineAverage(weekly.previous);
  if (!base || base.average <= 0 || base.average < settings.trafficMinClicks) return null;
  const dropPct = ((base.average - weekly.current) / base.average) * 100;
  if (dropPct + EPS < settings.trafficDropPct) return null;
  return {
    before: Math.round(base.average),
    after: weekly.current,
    dropPct: Math.round(dropPct),
    severity: dropPct + EPS >= 2 * settings.trafficDropPct ? "critical" : "warning",
    weeksUsed: base.weeksUsed,
  };
}

/** La baisse d'une alerte déjà ouverte persiste-t-elle ? (clics actuels <= avant × (1 − seuil %)). */
export function trafficDropPersists(openBefore: unknown, currentClicks: number, trafficDropPct: number): boolean {
  if (typeof openBefore !== "number" || !Number.isFinite(openBefore) || openBefore <= 0) return false;
  return currentClicks <= openBefore * (1 - trafficDropPct / 100) + EPS;
}

function frDay(day: IsoDate): string {
  return `${day.slice(8, 10)}/${day.slice(5, 7)}`;
}

/** Titre et détail de l'alerte de baisse de trafic. */
export function trafficDropContent(drop: TrafficDrop, week: GscWeek): { title: string; detail: AlertDetail } {
  return {
    title: `Baisse de trafic : −${drop.dropPct} % de clics sur la semaine du ${frDay(week.weekStart)} au ${frDay(week.weekEnd)}`,
    detail: {
      before: drop.before,
      after: drop.after,
      unit: "clic",
      note: `Baisse de ${drop.dropPct} % : ${drop.after} clics contre ${drop.before} en moyenne sur les ${drop.weeksUsed} semaines précédentes.`,
    },
  };
}

// ── Nouveaux mots-clés ───────────────────────────────────────

export interface QueryWeekStats {
  query: string;
  /** Impressions et Σ(position × impressions) de la semaine évaluée. */
  impressions: number;
  positionSum: number;
  /** Idem pour la semaine précédente (0 si la requête n'y figure pas). */
  prevImpressions: number;
  prevPositionSum: number;
}

export interface NewKeyword {
  query: string;
  impressions: number;
  position: number;
  previousPosition: number | null;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Requêtes dont la position moyenne passe dans le top 10 cette semaine alors qu'elle n'y était pas la semaine précédente
 * (absente ou au-delà), avec au moins `minImpressions` impressions. Triées par impressions décroissantes, puis par texte.
 * Renvoie la liste complète ; `capNewKeywords` applique le plafond.
 */
export function findNewKeywords(rows: QueryWeekStats[], minImpressions: number): NewKeyword[] {
  const found: NewKeyword[] = [];
  for (const r of rows) {
    if (r.impressions <= 0 || r.impressions < minImpressions) continue;
    const position = r.positionSum / r.impressions;
    if (position > TOP_POSITION + EPS) continue;
    const previousPosition = r.prevImpressions > 0 ? r.prevPositionSum / r.prevImpressions : null;
    if (previousPosition !== null && previousPosition <= TOP_POSITION + EPS) continue;
    found.push({ query: r.query, impressions: r.impressions, position: round1(position), previousPosition: previousPosition === null ? null : round1(previousPosition) });
  }
  return found.sort((a, b) => b.impressions - a.impressions || (a.query < b.query ? -1 : a.query > b.query ? 1 : 0));
}

/** Les 50 premières requêtes (déjà triées) sous forme de lignes de détail. */
export function capNewKeywords(list: NewKeyword[]): NonNullable<AlertDetail["items"]> {
  return list.slice(0, NEW_KEYWORDS_MAX_ITEMS).map((k) => ({ label: k.query.slice(0, 300), before: k.previousPosition, after: k.position }));
}

/** Titre et détail du message hebdomadaire des nouveaux mots-clés (gravité : information). */
export function newKeywordsContent(list: NewKeyword[], week: GscWeek): { title: string; detail: AlertDetail } {
  const n = list.length;
  const shown = Math.min(n, NEW_KEYWORDS_MAX_ITEMS);
  return {
    title: n === 1 ? "1 nouveau mot-clé dans le top 10 de Google cette semaine" : `${n} nouveaux mots-clés dans le top 10 de Google cette semaine`,
    detail: {
      items: capNewKeywords(list),
      unit: "place",
      note: `Semaine du ${frDay(week.weekStart)} au ${frDay(week.weekEnd)}${n > shown ? ` : les ${shown} requêtes les plus vues sur ${n}` : ""}.`,
    },
  };
}
