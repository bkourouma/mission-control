/**
 * Logique pure des composants de liste et de détail du superviseur (aucun React) : coût, durée et résumé d'une exécution,
 * troncature d'adresse, ligne de métadonnées d'une carte. Testée dans list-components.test.ts.
 */
import { EFFORT_LABELS, KIND_LABELS, SOURCE_LABELS } from "@/lib/seo/superviseur/types";
import { ageLabel, seenLabel } from "./logic";
import type { RecommendationDto } from "./types";

/** Coût en dollars à la française (« 1,25 $ ») ; nul ou absent : chaîne vide. */
export function costLabel(costUsd: number | null | undefined): string {
  if (costUsd === null || costUsd === undefined || !Number.isFinite(costUsd) || costUsd <= 0) return "";
  const digits = costUsd < 0.01 ? 4 : 2;
  const n = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(costUsd);
  return `${n.replace(/[  ]/g, " ")} $`;
}

/** Durée entre deux dates ISO : « 45 s », « 3 min 05 s », « 1 h 02 min » ; indéterminable : chaîne vide. */
export function durationLabel(startedAt: string, finishedAt: string | null | undefined): string {
  if (!finishedAt) return "";
  const ms = Date.parse(finishedAt) - Date.parse(startedAt);
  if (!Number.isFinite(ms) || ms < 0) return "";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${String(s % 60).padStart(2, "0")} s`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}

/** Adresse raccourcie pour l'affichage (le titre complet reste dans l'attribut `title`). */
export function truncateUrl(url: string, max = 60): string {
  const clean = url.trim().replace(/^https?:\/\/(www\.)?/i, "");
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`;
}

/** Éléments de la ligne méta d'une carte, dans l'ordre d'affichage (effort, type, source, ancienneté, nombre de vues). */
export function metaItems(rec: Pick<RecommendationDto, "effort" | "kind" | "source" | "firstSeenAt" | "seenCount">, now: Date = new Date()): string[] {
  return [
    `Effort ${EFFORT_LABELS[rec.effort].toLowerCase()}`,
    KIND_LABELS[rec.kind],
    SOURCE_LABELS[rec.source],
    `Détectée ${ageLabel(rec.firstSeenAt, now)}`,
    seenLabel(rec.seenCount),
  ];
}

/** Libellé complet d'un bouton d'action, qui nomme la recommandation (« Appliquer : <titre> »). */
export const actionAriaLabel = (verb: string, title: string): string => `${verb} : ${title}`;
