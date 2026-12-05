/**
 * Fin de période ramenée au dernier jour réellement importé : logique PURE (aucun accès base, utilisable côté client).
 *
 * Google (Search Console) livre ses chiffres avec 2 à 3 jours de retard ; GA4 avec environ un jour. Une période qui se
 * terminerait après le dernier jour importé tracerait ces jours à 0 (courbe qui plonge en fin de période) et fausserait
 * totaux et comparaison. On décale donc la période entière pour qu'elle finisse au dernier jour importé : période courante
 * et période précédente gardent la même longueur et sont toutes deux complètes. Les jours sans ligne AU MILIEU de la
 * période restent de vrais zéros (rien n'est changé à leur lecture).
 */
import { daysBetween, formatDayFr, resolvePeriod, shiftDays, type ResolvePeriodInput } from "@/lib/seo/period";
import type { IsoDate, ResolvedPeriod } from "@/lib/seo/types";

/** Au-delà de ce nombre de jours de décalage, les données sont dites « anciennes » (collecte arrêtée), pas « en retard ». */
export const DATA_END_STALE_DAYS = 3;

export interface DataEnd {
  /** Fin « théorique » de la période : aujourd'hui moins le retard de la source. */
  nominalEnd: IsoDate;
  /** Dernier jour importé (null : aucune donnée). */
  latest: IsoDate | null;
  /** Fin réellement retenue : la plus ancienne des deux. */
  end: IsoDate;
  /** Vrai si la période a été ramenée avant sa fin théorique. */
  capped: boolean;
  /** Nombre de jours retirés à la fin théorique (0 si non ramenée). */
  cappedDays: number;
}

/** Fin retenue : `nominalEnd`, ramenée à `latest` si le dernier jour importé est plus ancien. */
export function periodDataEnd(nominalEnd: IsoDate, latest: IsoDate | null | undefined): DataEnd {
  const last = latest ?? null;
  const capped = last !== null && last < nominalEnd;
  const end = capped ? last : nominalEnd;
  return { nominalEnd, latest: last, end, capped, cappedDays: capped ? daysBetween(end, nominalEnd, false) : 0 };
}

/**
 * `resolvePeriod` dont la fin est ramenée au dernier jour importé (`latest`). Sans `latest` (aucune donnée) ou avec un
 * `latest` égal ou postérieur à la fin théorique, le résultat est IDENTIQUE à `resolvePeriod(input)`.
 */
export function resolveDataPeriod(input: ResolvePeriodInput & { latest: IsoDate | null | undefined }): { period: ResolvedPeriod; dataEnd: DataEnd } {
  const { latest, ...rest } = input;
  const nominalEnd = shiftDays(rest.today, -(rest.lagDays ?? 0));
  const dataEnd = periodDataEnd(nominalEnd, latest);
  const period = dataEnd.capped ? resolvePeriod({ ...rest, today: dataEnd.end, lagDays: 0 }) : resolvePeriod(rest);
  return { period, dataEnd };
}

/**
 * Phrase à afficher près de la période, une seule fois ; null si la période n'a pas été ramenée (rien à dire).
 * `source` : nom affiché de la source (« Google », « GA4 »…).
 */
export function dataEndNote(dataEnd: DataEnd, source = "Google"): string | null {
  if (!dataEnd.capped || !dataEnd.latest) return null;
  const day = formatDayFr(dataEnd.latest);
  return dataEnd.cappedDays <= DATA_END_STALE_DAYS
    ? `Données jusqu'au ${day} : ${source} livre ses chiffres avec quelques jours de retard.`
    : `Données jusqu'au ${day} : aucune donnée plus récente n'a été importée.`;
}

/** Phrase pure : une source a cessé d'être importée (« Données Search Console jusqu'au 12 nov. 2026 : aucune donnée plus récente n'a été importée. »). */
export function sourceStoppedNote(sourceLabel: string, latest: IsoDate): string {
  return `Données ${sourceLabel} jusqu'au ${formatDayFr(latest)} : aucune donnée plus récente n'a été importée.`;
}

/**
 * Règle partagée des écrans qui mélangent plusieurs sources (Trafic, vue d'ensemble). Retard normal (jusqu'à
 * `DATA_END_STALE_DAYS`) : comme `resolveDataPeriod`, toute la période est décalée. Au-delà (`stale`), la collecte d'une source
 * est arrêtée : la période garde sa fin théorique (les sources à jour ne reculent pas), `dataEnd.capped` est faux (donc
 * `dataEndNote` renvoie null) et `dataEnd.latest` est conservé pour que l'écran coupe la source arrêtée à son dernier jour.
 */
export function resolveMixedSourcePeriod(input: ResolvePeriodInput & { latest: IsoDate | null | undefined }): { period: ResolvedPeriod; dataEnd: DataEnd; stale: boolean } {
  const resolved = resolveDataPeriod(input);
  if (resolved.dataEnd.capped && resolved.dataEnd.cappedDays > DATA_END_STALE_DAYS) {
    const { period, dataEnd } = resolveDataPeriod({ ...input, latest: null });
    return { period, dataEnd: { ...dataEnd, latest: resolved.dataEnd.latest }, stale: true };
  }
  return { ...resolved, stale: false };
}
