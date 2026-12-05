/**
 * Contrat des routes « Vitesse réelle » (`/api/seo/[siteId]/vitesse-reelle`) et de l'écran. Types et constantes PURS :
 * importables côté navigateur ET côté serveur. Les jours sont des textes AAAA-MM-JJ (UTC).
 *
 * Routes (session requise) :
 *   GET    ?jours=7|28|90 (défaut 28)       → WebVitalsOverviewDto
 *   POST   corps facultatif WebVitalsKeyActionBody → { key: WebVitalsKeyStateDto }  (201 à la création, 200 à la régénération)
 *   DELETE                                  → { key: WebVitalsKeyStateDto }  (clé révoquée : enabled = false)
 * Erreurs : `{ error, code? }` — 400 (période ou corps invalide), 404 site inconnu, 409 `site_archived`, 409 `key_exists`.
 */
import type { VitalDevice, VitalMetric, VitalRating } from "./metrics";

export type { VitalDevice, VitalMetric, VitalRating } from "./metrics";
export { VITAL_DEVICES, VITAL_METRICS, VITAL_RATINGS, VITAL_THRESHOLDS, VITAL_UNITS } from "./metrics";

/** Périodes proposées, en jours (jour courant UTC inclus). */
export const WEB_VITALS_PERIODS = [7, 28, 90] as const;
export type WebVitalsPeriod = (typeof WEB_VITALS_PERIODS)[number];
export const DEFAULT_WEB_VITALS_PERIOD: WebVitalsPeriod = 28;
/** Nom du paramètre d'URL de la période. */
export const WEB_VITALS_PERIOD_PARAM = "jours";

/** Chemin réservé qui regroupe les pages au-delà du plafond de pages distinctes par jour ; ne commence pas par « / ». */
export const OTHER_PAGES_PATH = "(autres pages)";
/** Pages distinctes enregistrées par site et par jour (la clé est publique : sans plafond, n'importe qui pourrait remplir la table). */
export const WEB_VITALS_MAX_PATHS_PER_DAY = 200;
/** Nombre de pages renvoyées dans la synthèse. */
export const WEB_VITALS_TOP_PAGES = 20;

/** Corps de POST : « create » (défaut) refuse s'il existe déjà une clé (409 `key_exists`) ; « regenerate » remplace l'éventuelle clé. */
export interface WebVitalsKeyActionBody {
  action?: "create" | "regenerate";
}

export interface WebVitalsKeyStateDto {
  /** Mesure active : une clé existe (hypothèse H3 : désactivée tant qu'aucune clé n'existe). */
  enabled: boolean;
  /** Clé publique (visible dans le HTML du site, ce n'est pas un secret) ; null si la mesure est désactivée. */
  key: string | null;
  /** Adresse du script, pour recalculer la balise côté navigateur (buildVitalsSnippet de ./snippet). */
  scriptUrl: string;
  /** Balise prête à coller (échantillonnage 1 = toutes les visites) ; null si la mesure est désactivée. */
  snippet: string | null;
}

/** Résumé d'une métrique sur un ensemble de mesures. */
export interface WebVitalMetricSummaryDto {
  metric: VitalMetric;
  /** 75e centile estimé (ms, ou score sans unité pour CLS) ; null sans mesure. Sa note `rating` est exacte (voir p75.ts). */
  p75: number | null;
  rating: VitalRating | null;
  samples: number;
  good: number;
  needsImprovement: number;
  poor: number;
  /** Part des mesures bonnes, 0..1 ; null sans mesure. */
  goodShare: number | null;
}

export interface WebVitalsDeviceSummaryDto {
  device: VitalDevice;
  /** Une entrée par métrique, dans l'ordre de VITAL_METRICS. */
  metrics: WebVitalMetricSummaryDto[];
}

export interface WebVitalsPageSummaryDto {
  /** Chemin (« /tarifs ») ou OTHER_PAGES_PATH. */
  path: string;
  /** Vrai pour la ligne qui regroupe les pages au-delà du plafond journalier. */
  isOther: boolean;
  /** Total des mesures de la page, toutes métriques confondues (sert au tri). */
  samples: number;
  metrics: WebVitalMetricSummaryDto[];
}

export interface WebVitalsTrendPointDto {
  day: string;
  /** p75 estimé du jour par métrique (null : aucune mesure ce jour-là). */
  p75: Record<VitalMetric, number | null>;
  samples: Record<VitalMetric, number>;
}

export interface WebVitalsSummaryDto {
  periodDays: WebVitalsPeriod;
  from: string;
  to: string;
  /** Vrai si au moins une mesure existe sur la période. */
  hasData: boolean;
  /** Une entrée par métrique, dans l'ordre de VITAL_METRICS (p75 null si aucune mesure). */
  metrics: WebVitalMetricSummaryDto[];
  /** Une entrée par appareil, dans l'ordre de VITAL_DEVICES. */
  devices: WebVitalsDeviceSummaryDto[];
  /** Pages les plus mesurées (au plus WEB_VITALS_TOP_PAGES), par mesures décroissantes. */
  pages: WebVitalsPageSummaryDto[];
  /** Un point par jour de la période, jours sans mesure compris (p75 null). */
  trend: WebVitalsTrendPointDto[];
  /** Vrai si le plafond de pages distinctes par jour a été atteint au moins un jour (ligne OTHER_PAGES_PATH présente). */
  pagesCapped: boolean;
}

export interface WebVitalsLimitsDto {
  /** Pages distinctes enregistrées par site et par jour ; au-delà, regroupées sous OTHER_PAGES_PATH. */
  maxPathsPerDay: number;
  /** Envois acceptés par site et par minute (au-delà, refusés ; conseiller data-sample). */
  maxBeaconsPerMinute: number;
}

export interface WebVitalsOverviewDto {
  site: { id: string; name: string; domain: string; archived: boolean };
  key: WebVitalsKeyStateDto;
  summary: WebVitalsSummaryDto;
  limits: WebVitalsLimitsDto;
}
