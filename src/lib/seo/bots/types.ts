import type { BotFamily } from "./catalog";

/** Types et constantes partagés par la lecture (serveur) et l'écran (client) : aucun accès à la base ici. */
export const BOT_PERIODS = [7, 28, 90] as const;
export type BotPeriodDays = (typeof BOT_PERIODS)[number];
export const BOT_DEFAULT_PERIOD: BotPeriodDays = 28;

export interface BotSummary {
  bot: string;
  family: BotFamily;
  publisher: string;
  role: string;
  hits: number;
  /** Passages ayant reçu une erreur (4xx ou 5xx). */
  errorHits: number;
  lastDay: string | null;
}

export interface BotDailySeries {
  bot: string;
  points: { date: string; value: number }[];
}

export interface BotPageRow {
  path: string;
  hits: number;
  bots: string[];
  /** Regroupement des pages au-delà du plafond quotidien : ce n'est pas une page. */
  grouped?: boolean;
}

export interface BotStatusRow {
  status: number;
  hits: number;
  /** Part des passages, entre 0 et 1. */
  share: number;
}

export interface BotErrorRow {
  path: string;
  status: number;
  hits: number;
  bots: string[];
}

export interface BotMissedPage {
  path: string;
  clicks: number;
  impressions: number;
}

export interface BotsDto {
  days: BotPeriodDays;
  range: { from: string; to: string };
  /** Vrai si au moins un passage est enregistré sur la période. */
  hasData: boolean;
  /** Vrai si le site a un enregistrement de passages, sur n'importe quelle période (pour distinguer « jamais branché » de « rien sur la période »). */
  everHadData: boolean;
  totals: { hits: number; aiHits: number; searchHits: number; otherHits: number; errorHits: number; errorShare: number };
  bots: BotSummary[];
  daily: BotDailySeries[];
  topAiPages: BotPageRow[];
  statuses: BotStatusRow[];
  errorPages: BotErrorRow[];
  /** Pages les plus vues dans Search Console sans aucun passage d'un robot IA. */
  missedPages: BotMissedPage[];
  /** Search Console a des données par page sur la période. */
  hasGscData: boolean;
  /** Nombre de jours de la période (jours pleins, robots d'IA) où des passages ont été regroupés sous « (autres pages) » faute de place : une page de `missedPages` a pu être lue ces jours-là. */
  groupedDays: number;
}

