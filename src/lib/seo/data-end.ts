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
import type { DateRange, IsoDate, ResolvedPeriod } from "@/lib/seo/types";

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
 * `source` : nom affiché de la source (« Google », « GA4 »…). `sourceLabel` (facultatif) : libellé de la source de données, affiché
 * après « Données » (« Données Search Console jusqu'au … ») ; sans lui, la phrase est celle des écrans.
 */
export function dataEndNote(dataEnd: DataEnd, source = "Google", sourceLabel?: string): string | null {
  if (!dataEnd.capped || !dataEnd.latest) return null;
  const day = formatDayFr(dataEnd.latest);
  const data = sourceLabel ? `Données ${sourceLabel}` : "Données";
  return dataEnd.cappedDays <= DATA_END_STALE_DAYS
    ? `${data} jusqu'au ${day} : ${source} livre ses chiffres avec quelques jours de retard.`
    : `${data} jusqu'au ${day} : aucune donnée plus récente n'a été importée.`;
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

export interface DataWindows {
  /** Fenêtre courante retenue (bornes incluses). */
  current: DateRange;
  /** Fenêtre précédente retenue, null si aucune n'était demandée. */
  previous: DateRange | null;
  /** Fin théorique (= `current.to` reçu), dernier jour livré, fin retenue. `capped` : les fenêtres ont été décalées. */
  dataEnd: DataEnd;
  /**
   * Vrai si la fenêtre courante dépasse le dernier jour livré de PLUS de `DATA_END_STALE_DAYS` jours (collecte arrêtée) :
   * les fenêtres sont alors rendues INCHANGÉES (pas de décalage), `dataEnd.capped` est faux et `dataEnd.latest` conservé ;
   * l'appelant ne doit ni comparer ni conclure à une baisse sur les jours postérieurs à `dataEnd.latest`.
   */
  stale: boolean;
}

/**
 * Même règle que `resolveMixedSourcePeriod`, pour des fenêtres FIXES déjà calculées (rapport, alerte, collecteur) :
 *  - aucune donnée (`latest` nul) ou données à jour (`latest` ≥ `current.to`) : fenêtres IDENTIQUES à l'entrée ;
 *  - retard normal (1 à `DATA_END_STALE_DAYS` jours) : les DEUX fenêtres sont décalées du même nombre de jours vers le passé,
 *    leur longueur et leur écart sont conservés, `current.to` = `latest` ;
 *  - au-delà : fenêtres inchangées, `stale` vrai.
 */
export function shiftWindowsToDataEnd(current: DateRange, previous: DateRange | null, latest: IsoDate | null | undefined): DataWindows {
  const dataEnd = periodDataEnd(current.to, latest);
  if (!dataEnd.capped) return { current, previous, dataEnd, stale: false };
  if (dataEnd.cappedDays > DATA_END_STALE_DAYS) {
    return { current, previous, dataEnd: { ...dataEnd, end: current.to, capped: false, cappedDays: 0 }, stale: true };
  }
  const shift = (r: DateRange): DateRange => ({ from: shiftDays(r.from, -dataEnd.cappedDays), to: shiftDays(r.to, -dataEnd.cappedDays) });
  return { current: shift(current), previous: previous ? shift(previous) : null, dataEnd, stale: false };
}
