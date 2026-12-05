/** Fenêtres de temps des points d'attention (logique pure : aucun accès à la base). */
import { lastGscDay } from "@/lib/seo/alerts/gsc-rules";
import { shiftDays } from "@/lib/seo/period";
import type { DateRange, IsoDate } from "@/lib/seo/types";

export const WINDOW_DAYS = 28;

export interface InsightWindows {
  current: DateRange;
  previous: DateRange;
}

/**
 * 28 derniers jours complets et les 28 précédents. Le dernier jour est celui que Google peut avoir publié : « aujourd'hui »
 * à Los Angeles (fuseau des jours Search Console) moins le délai de publication, comme l'import et les alertes.
 */
export function insightWindows(now: Date = new Date(), latest?: IsoDate | null): InsightWindows {
  const theoretical = lastGscDay(now);
  // Si Google n'a pas encore livré les derniers jours (dernier jour importé plus ancien), on s'arrête au dernier jour réellement reçu.
  const end = latest && latest < theoretical ? latest : theoretical;
  const start = shiftDays(end, -(WINDOW_DAYS - 1));
  const prevEnd = shiftDays(start, -1);
  return { current: { from: start, to: end }, previous: { from: shiftDays(prevEnd, -(WINDOW_DAYS - 1)), to: prevEnd } };
}
