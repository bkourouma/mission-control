import type { ChartMarker } from "@/components/seo/ui/chart-math";
import { ANNOTATION_TYPE_LABELS, type ChartAnnotationDto } from "./types";

/** Texte d'un repère : « Mise à jour Google : Core update de mars ». */
export function annotationMarkerLabel(a: Pick<ChartAnnotationDto, "type" | "label">): string {
  return `${ANNOTATION_TYPE_LABELS[a.type]} : ${a.label}`;
}

/** Annotations -> repères de courbe (libellé préfixé par le type). Les dates invalides sont ignorées par le graphique. */
export function annotationsToChartMarkers(annotations: readonly Pick<ChartAnnotationDto, "date" | "type" | "label">[]): ChartMarker[] {
  return annotations.map((a) => ({ date: a.date, label: annotationMarkerLabel(a) }));
}

/** Réunit plusieurs listes de repères (tâches faites, annotations…), triées par date puis libellé, sans doublon exact. */
export function mergeChartMarkers(...lists: readonly (readonly ChartMarker[])[]): ChartMarker[] {
  const seen = new Set<string>();
  const out: ChartMarker[] = [];
  for (const m of lists.flat()) {
    const key = `${m.date}\u0000${m.label}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(m);
  }
  return out.sort((a, b) => (a.date === b.date ? a.label.localeCompare(b.label, "fr") : a.date < b.date ? -1 : 1));
}

/** Réunit annotations manuelles et automatiques (par identifiant), les plus récentes en premier. */
export function mergeAnnotations(manual: readonly ChartAnnotationDto[], automatic: readonly ChartAnnotationDto[]): ChartAnnotationDto[] {
  const byId = new Map<string, ChartAnnotationDto>();
  for (const a of [...manual, ...automatic]) if (!byId.has(a.id)) byId.set(a.id, a);
  return [...byId.values()].sort((a, b) => (a.date === b.date ? a.label.localeCompare(b.label, "fr") : a.date < b.date ? 1 : -1));
}
