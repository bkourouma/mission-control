/** Fenêtres de temps des points d'attention (logique pure : aucun accès à la base). */
import { GSC_LAG_DAYS, shiftDays, todayIso } from "@/lib/seo/period";
import type { DateRange } from "@/lib/seo/types";

export const WINDOW_DAYS = 28;

export interface InsightWindows {
  current: DateRange;
  previous: DateRange;
}

/** 28 derniers jours complets (les 2 derniers jours, incomplets chez Google, sont ignorés) et les 28 précédents. */
export function insightWindows(now: Date = new Date()): InsightWindows {
  const end = shiftDays(todayIso(now), -GSC_LAG_DAYS);
  const start = shiftDays(end, -(WINDOW_DAYS - 1));
  const prevEnd = shiftDays(start, -1);
  return { current: { from: start, to: end }, previous: { from: shiftDays(prevEnd, -(WINDOW_DAYS - 1)), to: prevEnd } };
}
