/**
 * Regroupement des clics quotidiens en semaines complètes lundi-dimanche (logique PURE, dates AAAA-MM-JJ en UTC).
 *
 * Règles (documentées et testées) :
 * - une semaine n'est retenue que si elle est entièrement écoulée ET entièrement « fiable » : son dimanche doit
 *   être au plus égal à `min(dernier jour de données - 2 jours, aujourd'hui - 1 jour)`. Les 2 derniers jours de
 *   données (incomplets chez Google) et la semaine en cours ne comptent donc jamais ;
 * - une semaine en début de série qui a moins de 7 jours de données est écartée (la série commence à la première
 *   semaine complète) ;
 * - une semaine TROUÉE à l'intérieur de la série (moins de 7 jours, entre deux semaines complètes) est INTERPOLÉE
 *   linéairement entre ses voisines complètes, de façon à garder un pas régulier (nécessaire au lissage) ;
 * - une semaine en fin de série avec moins de 7 jours est exclue (aucune extrapolation).
 */
import { shiftDays } from "@/lib/seo/period";

export interface DayClicks {
  date: string; // AAAA-MM-JJ
  clicks: number;
}

export interface WeekPoint {
  weekStart: string; // le lundi, AAAA-MM-JJ
  clicks: number;
  /** Vrai si la valeur a été interpolée (semaine trouée à l'intérieur de la série). */
  interpolated: boolean;
}

/** Lundi de la semaine contenant `date` (UTC). */
export function mondayOf(date: string): string {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 = dimanche
  return shiftDays(date, -((dow + 6) % 7));
}

/** Dernier jour utilisable : 2 jours avant la dernière donnée, jamais après hier. */
export function lastUsableDay(latestData: string, today: string): string {
  const a = shiftDays(latestData, -2);
  const b = shiftDays(today, -1);
  return a < b ? a : b;
}

export function groupWeeklyClicks(days: readonly DayClicks[], today: string): WeekPoint[] {
  if (days.length === 0) return [];
  const byDay = new Map<string, number>();
  let latest = days[0].date;
  for (const d of days) {
    byDay.set(d.date, (byDay.get(d.date) ?? 0) + d.clicks);
    if (d.date > latest) latest = d.date;
  }
  const limit = lastUsableDay(latest, today);
  const sorted = [...byDay.keys()].sort();
  const firstMonday = mondayOf(sorted[0]);

  const weeks: Array<{ weekStart: string; clicks: number | null }> = [];
  for (let monday = firstMonday; shiftDays(monday, 6) <= limit; monday = shiftDays(monday, 7)) {
    let sum = 0;
    let count = 0;
    for (let i = 0; i < 7; i++) {
      const v = byDay.get(shiftDays(monday, i));
      if (v !== undefined) {
        sum += v;
        count++;
      }
    }
    weeks.push({ weekStart: monday, clicks: count === 7 ? sum : null });
  }

  // Début et fin : on retire les semaines incomplètes ; à l'intérieur : interpolation linéaire.
  let start = 0;
  while (start < weeks.length && weeks[start].clicks === null) start++;
  let end = weeks.length - 1;
  while (end >= start && weeks[end].clicks === null) end--;
  const kept = weeks.slice(start, end + 1);
  const out: WeekPoint[] = [];
  for (let i = 0; i < kept.length; i++) {
    const w = kept[i];
    if (w.clicks !== null) {
      out.push({ weekStart: w.weekStart, clicks: w.clicks, interpolated: false });
      continue;
    }
    let p = i - 1;
    while (kept[p].clicks === null) p--;
    let n = i + 1;
    while (kept[n].clicks === null) n++;
    const a = kept[p].clicks as number;
    const b = kept[n].clicks as number;
    out.push({ weekStart: w.weekStart, clicks: Math.round(a + ((b - a) * (i - p)) / (n - p)), interpolated: true });
  }
  return out;
}
