/**
 * CONTRAT des lectures Search Console (implémenté par `gsc-queries.ts`, consommé par les écrans Search Console).
 *
 * Types uniquement, sérialisables (dates en texte AAAA-MM-JJ ou ISO, aucun Date, aucun import Prisma) :
 * utilisables côté serveur ET côté navigateur.
 *
 * Conventions :
 * - `ctr` est une fraction 0..1 ; `position` est la position moyenne (plus petit = meilleur), pondérée par les impressions.
 * - Variations relatives : `(courant - précédent) / précédent`, `null` si la période précédente est absente ou nulle.
 *   Exception : la position, dont la variation est une DIFFÉRENCE absolue `courant - précédent` (négatif = amélioration).
 * - « période précédente » = `ResolvedPeriod.previous` (`src/lib/seo/period.ts`) ; null si la comparaison n'est pas demandée.
 */
import type { GscTotals, IsoDate, SeoSyncKind, SeoSyncStatus } from "@/lib/seo/types";

export type GscMetricKey = "clicks" | "impressions" | "ctr" | "position";
export type GscDimension = "query" | "page" | "country" | "device";

/** Premier et dernier jour réellement stockés (lignes `GscDay` avec device = 'ALL'). `null` si rien n'a été importé. */
export interface GscDataBounds {
  earliest: IsoDate | null;
  latest: IsoDate | null;
}

/**
 * Vue d'ensemble d'une période : totaux et séries journalières. Lit UNIQUEMENT `GscDay` (device = 'ALL') : les totaux
 * incluent donc les requêtes anonymisées, et un graphique 12 mois ne balaie jamais `GscRow`.
 */
export interface GscOverview {
  /** Au moins un jour de données dans la période courante. */
  hasData: boolean;
  bounds: GscDataBounds;
  /**
   * Totaux de la période (ctr = clics / impressions ; position pondérée par les impressions) et variation vs période précédente.
   * `current` est null pour le CTR et la position quand la période n'a aucune impression ; `previous` est null quand la comparaison
   * n'est pas demandée OU que la période précédente n'a aucun jour de données (jamais 0 pour « pas de donnée »).
   * `change` : variation relative pour clics, impressions et CTR ; DIFFÉRENCE absolue (courant - précédent) pour la position.
   */
  totals: Record<GscMetricKey, GscMetricDelta>;
  /**
   * Une série par indicateur, un point par jour. Jours sans donnée : clics et impressions = 0 ; CTR et position = null
   * (pas de donnée : 0 se lirait « mieux que 1 » sur un axe de position). Idem pour la période précédente.
   */
  series: Record<GscMetricKey, GscTrendSeries>;
  /**
   * Portée du site restreinte (SUBFOLDER ou URL) : les chiffres ne portent que sur les pages de la portée et n'incluent PAS les
   * requêtes anonymisées par Google (absentes de GscRow, donc impossibles à rattacher à une page). Absent = false (propriété entière).
   */
  scopeRestricted?: boolean;
  /** Filtre de marque actif (requêtes de marque ou hors marque) : les requêtes anonymisées par Google ne sont comptées dans aucun des deux. Absent = false. */
  brandRestricted?: boolean;
}

/** Valeur d'un indicateur et son évolution (voir `GscOverview.totals` pour les règles de null et la variation de position). */
export interface GscMetricDelta {
  current: number | null;
  previous: number | null;
  change: number | null;
}

/** Un point journalier ; `value` est null quand il n'y a pas de donnée ce jour-là. */
export interface GscTrendPoint {
  date: IsoDate;
  value: number | null;
}

/** Série journalière d'un indicateur, avec la même série sur la période précédente (comparaison). */
export interface GscTrendSeries {
  id: GscMetricKey;
  label: string;
  /** UN point par jour de la période courante. */
  points: GscTrendPoint[];
  /** UN point par jour de la période précédente (même longueur que `points`, alignement par rang) ; absent sans comparaison. */
  previous?: GscTrendPoint[];
}

/** Une ligne d'un tableau par dimension (requête, page, pays, appareil). */
export interface GscDimensionRow extends GscTotals {
  /** La requête, l'URL de la page, le code pays (3 lettres minuscules) ou l'appareil (DESKTOP / MOBILE / TABLET). */
  key: string;
  /** Mêmes indicateurs sur la période précédente ; null sans comparaison ou si la clé n'y apparaît pas. */
  previous: GscTotals | null;
  clicksChange: number | null;
  impressionsChange: number | null;
  ctrChange: number | null;
  /** Différence de position (courant - précédent) ; null si pas de période précédente pour cette clé. */
  positionDiff: number | null;
}

export interface GscDimensionResult {
  dimension: GscDimension;
  /** Triées par clics décroissants, limitées à `limit` (défaut 1000). */
  rows: GscDimensionRow[];
  /** Nombre de clés distinctes dans la période (avant limite). */
  total: number;
  truncated: boolean;
  /**
   * Portée du site restreinte (SUBFOLDER ou URL) : les chiffres ne portent que sur les pages de la portée et n'incluent PAS les
   * requêtes anonymisées par Google (absentes de GscRow, donc impossibles à rattacher à une page). Absent = false (propriété entière).
   */
  scopeRestricted?: boolean;
  /** Filtre de marque actif (requêtes de marque ou hors marque) : les requêtes anonymisées par Google ne sont comptées dans aucun des deux. Absent = false. */
  brandRestricted?: boolean;
}

/** Un point de la courbe « CTR par position » : lignes dont la position moyenne arrondie vaut `position` (1..20 ; 20 = « 20 et plus »). */
export interface GscCtrPoint {
  position: number;
  impressions: number;
  clicks: number;
  /** clics / impressions du groupe. */
  ctr: number;
}

/** Une requête ou une page en forte hausse / forte baisse de clics entre la période précédente et la période courante. */
export interface GscMover {
  key: string;
  clicks: number;
  previousClicks: number;
  /** clics - clics précédents (positif = hausse). */
  delta: number;
  /** Variation relative ; null si previousClicks vaut 0. */
  change: number | null;
  impressions: number;
  position: number;
}

export interface GscMovers {
  dimension: "query" | "page";
  /** Plus fortes hausses (delta > 0, décroissant). Vides si la période précédente est absente. */
  gains: GscMover[];
  /** Plus fortes baisses (delta < 0, la plus forte baisse d'abord). */
  losses: GscMover[];
  /**
   * Portée du site restreinte (SUBFOLDER ou URL) : les chiffres ne portent que sur les pages de la portée et n'incluent PAS les
   * requêtes anonymisées par Google (absentes de GscRow, donc impossibles à rattacher à une page). Absent = false (propriété entière).
   */
  scopeRestricted?: boolean;
  /** Filtre de marque actif (requêtes de marque ou hors marque) : les requêtes anonymisées par Google ne sont comptées dans aucun des deux. Absent = false. */
  brandRestricted?: boolean;
}

/** Une collecte (ligne `SeoSyncRun`) telle qu'affichée. Dates en ISO. */
export interface GscSyncRunInfo {
  id: string;
  kind: SeoSyncKind;
  status: SeoSyncStatus;
  attempts: number;
  rowCount: number;
  rangeFrom: IsoDate | null;
  rangeTo: IsoDate | null;
  /** Message en français, sans clé ni réponse brute. */
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
  /** Dernier signe de vie de la collecte (ISO) ; null si jamais renseigné (lignes antérieures à la colonne). Sert à juger si elle est vivante. */
  heartbeatAt?: string | null;
}

/** Dernier état de collecte Search Console d'un site. */
export interface GscSyncState {
  /** Dernière collecte, quel que soit son statut ; null si aucune n'a jamais été lancée. */
  latest: GscSyncRunInfo | null;
  /** Dernière collecte réussie. */
  lastSuccess: GscSyncRunInfo | null;
  /**
   * Une collecte VIVANTE est en cours (RUNNING) ou en attente de nouvelle tentative (RETRYING) : dernier signe de vie
   * (`heartbeatAt`, à défaut `startedAt`) de moins de 30 minutes. Une collecte périmée n'est pas « en cours ».
   */
  running: boolean;
  /** La reprise de l'historique (16 mois) est terminée (une collecte BACKFILL a réussi). */
  backfillDone: boolean;
  /** Les anciennes données sont en cours de suppression (changement de propriété) : aucune collecte ne démarre avant la fin. */
  purging?: boolean;
}
