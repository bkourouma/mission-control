/**
 * Types partagés du module SEO (côté serveur ET navigateur : aucun import de Prisma ni de Node ici).
 * Les dates « jour » sont des textes AAAA-MM-JJ, sans fuseau (voir prisma/schema.prisma, section « Module SEO »).
 */

/** Jour au format AAAA-MM-JJ. */
export type IsoDate = string;

/** Intervalle de jours, bornes incluses. */
export interface DateRange {
  from: IsoDate;
  to: IsoDate;
}

/** Périodes proposées par le sélecteur : 7 jours, 28 jours, 3 mois, 12 mois, tout l'historique. */
export const PERIOD_KEYS = ["7d", "28d", "3m", "12m", "all"] as const;
export type PeriodKey = (typeof PERIOD_KEYS)[number];

/** Période demandée, résolue en dates. `previous` = période de comparaison (null si non demandée ou impossible, ex. « tout »). */
export interface ResolvedPeriod {
  key: PeriodKey;
  current: DateRange;
  previous: DateRange | null;
  /** Nombre de jours de `current`. */
  days: number;
  /** La comparaison à la période précédente est-elle demandée ? */
  compare: boolean;
}

export type SiteScope = "DOMAIN" | "SUBDOMAIN" | "SUBFOLDER" | "URL";
export type SeoSyncSource = "GSC" | "GA4";
export type SeoSyncKind = "BACKFILL" | "DAILY";
export type SeoSyncStatus = "RUNNING" | "SUCCESS" | "RETRYING" | "FAILED";

/** Un site (projet SEO) tel qu'il circule entre le serveur et les écrans. */
export interface SiteSummary {
  id: string;
  name: string;
  domain: string;
  scope: SiteScope;
  scopeValue: string;
  country: string;
  language: string;
  city: string | null;
  gscProperty: string | null;
  ga4PropertyId: string | null;
  umamiWebsiteId: string | null;
  folderId: string | null;
  archived: boolean;
}

/** Un point d'une courbe (une valeur par jour). */
export interface TrendPoint {
  date: IsoDate;
  value: number;
}

/** Une courbe du graphique de tendance, avec éventuellement la même courbe sur la période précédente (comparaison). */
export interface TrendSeries {
  id: string;
  label: string;
  /** Couleur CSS (ex. « var(--chart-1) ») ; à défaut, la palette du graphique. */
  color?: string;
  points: TrendPoint[];
  /** Période précédente, alignée sur `points` par rang (le 1er point précédent est comparé au 1er point courant). */
  previous?: TrendPoint[];
}

/** Les quatre indicateurs de Search Console. `ctr` est une fraction 0..1 ; `position` est la position moyenne (plus petit = meilleur). */
export interface GscTotals {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

/** Valeur d'un indicateur et son évolution par rapport à la période précédente. */
export interface MetricDelta {
  current: number;
  previous: number | null;
  /** Variation relative (0,12 = +12 %) ; null si la période précédente est absente ou nulle. */
  change: number | null;
}

/**
 * Bilan d'un tour d'import (Search Console ou GA4), renvoyé par `runGscImports()` / `runGa4Imports()`.
 * `sites` = sites traités, `rows` = lignes écrites, `failures` = sites en échec ce tour-ci.
 */
export interface ImportSummary {
  sites: number;
  rows: number;
  failures: number;
}
