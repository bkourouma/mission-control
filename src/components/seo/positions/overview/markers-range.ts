/** Fenêtre de dates des repères de réalisation pour les courbes hebdomadaires de Positions. */

/**
 * Du premier au dernier relevé hebdomadaire présent (bornes incluses, AAAA-MM-JJ) : c'est l'étendue de l'axe de la courbe,
 * un repère hors de cette étendue ne serait pas dessiné. `null` s'il n'y a aucune semaine.
 */
export function weeksMarkerRange(weeks: readonly { week: string }[]): { from: string; to: string } | null {
  if (weeks.length === 0) return null;
  let from = weeks[0].week;
  let to = weeks[0].week;
  for (const w of weeks) {
    if (w.week < from) from = w.week;
    if (w.week > to) to = w.week;
  }
  return { from, to };
}
