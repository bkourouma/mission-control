import type { CompetitorsContext } from "@/lib/seo/competitors-types";

/**
 * Raison pour laquelle l'écran n'a aucun relevé à comparer :
 * - `no-keywords` : aucun mot-clé suivi ;
 * - `archived` : site archivé, plus aucune collecte ;
 * - `not-configured` : mots-clés suivis, mais DataForSEO n'est pas relié (aucun relevé possible) ;
 * - `pending` : mots-clés suivis, aucun relevé encore enregistré (premier relevé en cours de collecte) ;
 * - `no-data` : des relevés existent pour le site, mais pas pour cet appareil / cette semaine.
 */
export type RankingsEmptyKind = "no-keywords" | "archived" | "not-configured" | "pending" | "no-data";

type EmptyInput = Pick<CompetitorsContext, "trackedKeywords" | "archived" | "devicesWithData" | "latestWeek" | "keywordCount" | "excludedCount">;

/** Null s'il y a des relevés à comparer (dernière semaine non vide). */
export function rankingsEmptyKind(context: EmptyInput, opts: { dataForSeoConfigured: boolean }): RankingsEmptyKind | null {
  if (context.latestWeek !== null && context.keywordCount + (context.excludedCount ?? 0) > 0) return null;
  // Des relevés existent, mais pas pour l'appareil retenu (ou aucun mot-clé relevé la dernière semaine).
  if (context.devicesWithData.length > 0) return "no-data";
  if (context.trackedKeywords <= 0) return "no-keywords";
  if (context.archived) return "archived";
  if (!opts.dataForSeoConfigured) return "not-configured";
  return "pending";
}

/** Titre de l'encadré de chaque raison. */
export const RANKINGS_EMPTY_TITLES: Record<RankingsEmptyKind, string> = {
  "no-keywords": "Aucun mot-clé suivi pour ce site",
  archived: "Site archivé : aucun relevé n'est collecté",
  "not-configured": "Le suivi des positions n'est pas encore configuré",
  pending: "Premier relevé en cours de collecte",
  "no-data": "Aucun relevé pour cet appareil",
};

/** « 1 mot-clé est suivi » / « 12 mots-clés sont suivis ». */
export function trackedSentence(count: number): string {
  return count > 1 ? `${count} mots-clés sont suivis` : "1 mot-clé est suivi";
}

export const positionsOverviewHref = (siteId: string) => `/seo/${encodeURIComponent(siteId)}/positions/vue-ensemble`;
export const competitorsSettingsHref = (siteId: string) => `/seo/${encodeURIComponent(siteId)}/parametres#concurrents`;
export const discoveryHref = (siteId: string) => `/seo/${encodeURIComponent(siteId)}/concurrents?vue=decouverte`;
export const domainViewHref = (siteId: string) => `/seo/${encodeURIComponent(siteId)}/concurrents?vue=domaine`;
