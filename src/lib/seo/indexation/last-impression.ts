/**
 * Mention « Dernière impression enregistrée » de l'écran Search Console : quand la collecte est à jour mais qu'aucune
 * impression n'a été enregistrée depuis au moins 7 jours, l'écran le dit en clair au lieu de laisser croire à des données
 * récentes. TypeScript pur (aucune lecture en base) : la lecture du dernier jour avec impressions est dans `read.ts`.
 */
import { daysBetween, formatDayFr } from "@/lib/seo/period";
import type { IsoDate } from "@/lib/seo/types";

/** Jours sans impression (jusqu'à la fin de la collecte) à partir desquels la mention apparaît. */
export const NO_IMPRESSION_MIN_DAYS = 7;
/** Une collecte réussie depuis moins de 72 h est « à jour » (la collecte Search Console tourne toutes les heures). */
export const FRESH_COLLECTION_HOURS = 72;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface LastImpressionInput {
  /** Dernier jour (AAAA-MM-JJ) avec au moins une impression enregistrée ; null si aucun. */
  lastImpressionDay: IsoDate | null;
  /** Dernier jour couvert par la dernière collecte réussie (AAAA-MM-JJ) ; null si inconnu. */
  collectedTo: IsoDate | null;
  /** Fin de la dernière collecte réussie (ISO) ; null si aucune. */
  lastSuccessAt: string | null;
  /** Des journées Search Console sont enregistrées pour ce site. */
  hasAnyData: boolean;
  /** Aujourd'hui (AAAA-MM-JJ), pour « il y a N jours ». */
  today: IsoDate;
  now: Date;
}

export interface LastImpressionNotice {
  lastImpressionDay: IsoDate | null;
  /** Jours écoulés depuis la dernière impression (null si aucune impression). */
  daysAgo: number | null;
  /** « Dernière impression enregistrée : 26 oct. 2026 (il y a 40 jours) ». */
  text: string;
}

/** Vrai si la dernière collecte réussie a moins de `FRESH_COLLECTION_HOURS` heures. */
export function collectionIsFresh(lastSuccessAt: string | null, now: Date): boolean {
  if (!lastSuccessAt) return false;
  const at = Date.parse(lastSuccessAt);
  return Number.isFinite(at) && now.getTime() - at <= FRESH_COLLECTION_HOURS * 3_600_000 && at <= now.getTime() + 60_000;
}

/** Mention à afficher, ou null (collecte pas à jour, aucune donnée, ou impressions récentes). */
export function lastImpressionNotice(input: LastImpressionInput): LastImpressionNotice | null {
  if (!input.hasAnyData || !collectionIsFresh(input.lastSuccessAt, input.now)) return null;
  if (!input.collectedTo || !ISO_DAY.test(input.collectedTo) || !ISO_DAY.test(input.today)) return null;
  if (input.lastImpressionDay === null) {
    return { lastImpressionDay: null, daysAgo: null, text: "Aucune impression enregistrée dans les données collectées." };
  }
  if (!ISO_DAY.test(input.lastImpressionDay)) return null;
  if (daysBetween(input.lastImpressionDay, input.collectedTo, false) < NO_IMPRESSION_MIN_DAYS) return null;
  const daysAgo = Math.max(0, daysBetween(input.lastImpressionDay, input.today, false));
  const ago = daysAgo === 0 ? "aujourd’hui" : `il y a ${daysAgo} ${daysAgo > 1 ? "jours" : "jour"}`;
  return {
    lastImpressionDay: input.lastImpressionDay,
    daysAgo,
    text: `Dernière impression enregistrée : ${formatDayFr(input.lastImpressionDay)} (${ago})`,
  };
}
