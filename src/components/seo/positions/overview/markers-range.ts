import { shiftDays } from "@/lib/seo/period";

/** Jours qui suivent le dernier relevé hebdomadaire et dont les repères s'y rattachent. */
export const WEEK_TAIL_DAYS = 6;

/** Fenêtre de dates des repères de réalisation pour les courbes hebdomadaires de Positions. */

/**
 * Du premier relevé hebdomadaire au dernier plus 6 jours (bornes incluses, AAAA-MM-JJ) : l'étendue de l'axe de la courbe, plus
 * la fin de la dernière semaine, dont les repères se rattachent à ce dernier relevé. Un repère hors de cette étendue ne serait pas dessiné. `null` s'il n'y a aucune semaine.
 */
export function weeksMarkerRange(weeks: readonly { week: string }[]): { from: string; to: string } | null {
  if (weeks.length === 0) return null;
  let from = weeks[0].week;
  let to = weeks[0].week;
  for (const w of weeks) {
    if (w.week < from) from = w.week;
    if (w.week > to) to = w.week;
  }
  return { from, to: shiftDays(to, WEEK_TAIL_DAYS) };
}
