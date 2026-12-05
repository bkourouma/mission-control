import { OTHER_PAGES_PATH } from "@/lib/seo/web-vitals/api-types";
import { shiftDays } from "@/lib/seo/period";

/** Logique pure de la lecture des passages de robots (testable sans base). */

/** Libellé affiché pour le regroupement des pages au-delà du plafond quotidien. */
export const GROUPED_PAGES_LABEL = "Autres pages (regroupées)";

/** Vrai pour le chemin réservé qui regroupe les pages en trop : ce n'est pas une page. */
export const isGroupedPath = (path: string): boolean => path === OTHER_PAGES_PATH;

/**
 * Période de `days` jours pleins qui se termine HIER (UTC) : le jour en cours est incomplet, il n'est ni tracé ni compté.
 */
export function completedRange(now: Date, days: number): { from: string; to: string } {
  const today = now.toISOString().slice(0, 10);
  const to = shiftDays(today, -1);
  return { from: shiftDays(to, -(days - 1)), to };
}
