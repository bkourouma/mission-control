/**
 * Suivi des mises en ligne (SeoReleaseCheckup) : contrat partagé entre le worker, les rappels et l'écran. Types et constantes PURS.
 *
 * Aucune dépense : tout est relu dans les positions (`SeoRankCheck`) et les données Search Console (`GscPageDay`) déjà en base.
 * Une variation affichée est un repère temporel, jamais la preuve d'un effet de la mise en ligne (voir CORRELATION_NOTICE).
 */
import type { RankDevice } from "@/lib/seo/rank-types";

export const RELEASE_HORIZONS = [7, 28] as const;
export type ReleaseHorizon = (typeof RELEASE_HORIZONS)[number];
export type HorizonStatus = "PENDING" | "DONE" | "INSUFFICIENT";

/** Après l'échéance, délai pendant lequel on attend un relevé assez récent avant de conclure « données insuffisantes ». */
export const HORIZON_WAIT_DAYS = 8;
/** Une position relevée plus de ce nombre de jours avant la mise en ligne ne sert pas de référence. */
export const BASELINE_MAX_AGE_DAYS = 35;
/** Une mise en ligne antérieure à l'activation de plus de ce délai n'est jamais suivie (pas de création en masse). */
export const ACTIVATION_TOLERANCE_HOURS = 48;

/** Une position relevée (le relevé ERREUR n'est jamais retenu ; SUSPECT est « à confirmer »). `position` null = hors du top 100. */
export interface ReleasePoint {
  checkedAt: string; // ISO
  position: number | null;
  url: string | null;
  suspect: boolean;
}

/** Référence d'un mot-clé sur un appareil à un lieu ; `point` null = aucun relevé exploitable avant la mise en ligne. */
export interface BaselineEntry {
  keywordId: string;
  query: string;
  device: RankDevice;
  locationCode: number;
  languageCode: string;
  point: ReleasePoint | null;
}

export interface ReleaseBaseline {
  version: 1;
  capturedAt: string;
  entries: BaselineEntry[];
}

export interface ResultEntry {
  keywordId: string;
  device: RankDevice;
  locationCode: number;
  /** Premier relevé exploitable à partir de l'échéance (même lieu, même langue) ; null = aucun. */
  after: ReleasePoint | null;
  /** Le mot-clé a été supprimé ou n'est plus suivi. */
  removed: boolean;
}

/** Totaux Search Console des pages concernées sur une fenêtre de jours (bornes incluses). */
export interface GscWindow {
  from: string; // AAAA-MM-JJ
  to: string;
  daysWithData: number;
  clicks: number;
  impressions: number;
  position: number | null; // position moyenne pondérée par les impressions
}

export interface ReleaseResult {
  version: 1;
  evaluatedAt: string;
  entries: ResultEntry[];
  /** null = aucune donnée Search Console sur les pages concernées. */
  gsc: { before: GscWindow; after: GscWindow } | null;
}

// ── Vue de l'écran ───────────────────────────────────────────

export interface ReleaseHorizonView {
  days: ReleaseHorizon;
  status: HorizonStatus;
  dueAt: string;
  evaluatedAt: string | null;
  gsc: ReleaseResult["gsc"];
}

export interface ReleaseRowView {
  keywordId: string;
  query: string;
  device: RankDevice;
  before: ReleasePoint | null;
  /** Relevé retenu à chaque échéance ; null = pas (encore) de relevé. */
  after: Record<ReleaseHorizon, ReleasePoint | null>;
  removed: boolean;
}

export interface ReleaseCheckupView {
  id: string;
  title: string;
  repo: string;
  prNumber: number;
  prUrl: string | null;
  pages: string[];
  releasedAt: string;
  horizons: Record<ReleaseHorizon, ReleaseHorizonView>;
  rows: ReleaseRowView[];
  /** Retour arrière effectif après la mise en ligne : plus de rappel ni de relevé payant. */
  cancelled: boolean;
  /** Mots-clés encore suivis de cette mise en ligne : cibles possibles d'un relevé à la demande (payant). */
  refreshableKeywordIds: string[];
}
