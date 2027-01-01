/** Dates des alertes, en français. Module pur, partagé entre les textes enregistrés, les messages et la carte. */

const LONG_DAY = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** « 12 octobre 2026 » pour un lundi ISO (AAAA-MM-JJ) ; texte inchangé s'il n'a pas cette forme. */
export function weekLabel(isoDay: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDay)) return isoDay;
  const day = new Date(`${isoDay}T00:00:00.000Z`);
  return Number.isNaN(day.getTime()) ? isoDay : LONG_DAY.format(day).replace(/^1 /, "1er ");
}
