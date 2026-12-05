/**
 * Règle UNIQUE « contenu en déclin » (Search Console), partagée par l'onglet « Contenus en déclin » (`gsc-opportunities.ts`) et
 * l'inventaire de contenu (`content-inventory/status.ts`). PUR : aucun import de Prisma ni de Node (importable côté client).
 *
 * Une page décline si elle avait au moins `DECLINE_MIN_PREVIOUS_CLICKS` clics sur la fenêtre précédente ET perd au moins
 * `DECLINE_MIN_DROP_CLICKS` clics ET au moins `DECLINE_MIN_DROP_RATIO` (fraction) de ses clics. Seuils de volume : évitent de
 * signaler le bruit des pages à quelques clics.
 */

export const DECLINE_MIN_PREVIOUS_CLICKS = 20;
export const DECLINE_MIN_DROP_RATIO = 0.3;
export const DECLINE_MIN_DROP_CLICKS = 10;

/** Variation relative des clics (courant vs précédent) ; null si le précédent est nul ou invalide. */
export function clicksTrend(clicks: number, previousClicks: number): number | null {
  if (!Number.isFinite(clicks) || !Number.isFinite(previousClicks) || previousClicks <= 0) return null;
  return (clicks - previousClicks) / previousClicks;
}

/** La page est-elle en déclin selon la règle unique ? */
export function isDecliningClicks(clicks: number, previousClicks: number): boolean {
  if (!Number.isFinite(clicks) || !Number.isFinite(previousClicks)) return false;
  if (!(previousClicks >= DECLINE_MIN_PREVIOUS_CLICKS)) return false;
  const drop = previousClicks - clicks;
  return drop >= DECLINE_MIN_DROP_CLICKS && drop / previousClicks >= DECLINE_MIN_DROP_RATIO;
}
