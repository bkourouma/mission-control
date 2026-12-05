/**
 * Annotations des courbes : entrée serveur. Les composants (navigateur) importent `./types`, `./schema` ou `./convert`
 * directement, jamais cet index (il tire Prisma).
 */
import { shiftDays } from "@/lib/seo/period";
import { loadAutomaticAnnotations } from "./auto";
import { mergeAnnotations } from "./convert";
import { listManualAnnotations, type DateRange } from "./store";
import type { ChartAnnotationDto } from "./types";

export * from "./types";
export * from "./schema";
export * from "./convert";
export { loadAutomaticAnnotations, readAutomaticAnnotations } from "./auto";
export { createAnnotation, deleteAnnotation, listManualAnnotations, toDto, updateAnnotation, type DateRange } from "./store";

/** Annotations manuelles (erreur remontée) et événements automatiques (erreur = vide) du site dans la plage. */
export async function loadAnnotations(siteId: string, range: Partial<DateRange> = {}): Promise<ChartAnnotationDto[]> {
  const to = range.to ?? new Date().toISOString().slice(0, 10);
  const from = range.from ?? shiftDays(to, -365);
  const [manual, automatic] = await Promise.all([listManualAnnotations(siteId, { from, to }), loadAutomaticAnnotations(siteId, { from, to })]);
  return mergeAnnotations(manual, automatic);
}

/** Pour les écrans à courbes : comme `loadAnnotations`, mais jamais bloquant (erreur = liste vide, journalisée). */
export async function loadChartAnnotations(siteId: string, range: DateRange): Promise<ChartAnnotationDto[]> {
  try {
    return await loadAnnotations(siteId, range);
  } catch (error) {
    console.error("[seo] annotations des courbes illisibles", error);
    return [];
  }
}

/**
 * Fenêtre de lecture de l'écran des positions : de la plus ancienne des deux dates (début de la courbe, ou il y a 2 ans) jusqu'à un an
 * dans le futur, pour qu'une annotation datée plus tard (mise à jour annoncée) ne disparaisse pas de la liste.
 */
export function annotationsWindow(range: DateRange | null, today: string = new Date().toISOString().slice(0, 10)): DateRange {
  const floor = shiftDays(today, -730);
  const from = range && range.from < floor ? range.from : floor;
  const ceil = shiftDays(today, 366);
  return { from, to: range && range.to > ceil ? range.to : ceil };
}
