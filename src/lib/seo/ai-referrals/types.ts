/** Contrat de l'API « Visites venues des assistants IA » (types seuls, importables côté navigateur). */
import type { AiReferralSource } from "./classify";

export const AI_REFERRAL_PERIODS = [7, 28, 90] as const;
export type AiReferralPeriod = (typeof AI_REFERRAL_PERIODS)[number];

/** `not_configured` : Umami absent du serveur ; `not_linked` : site sans site Umami ; `linked` : mesure possible. */
export type AiReferralLink = "not_configured" | "not_linked" | "linked";

export interface AiReferralSourceRow {
  source: AiReferralSource;
  visits: number;
  /** Part du total en % (0 si le total est nul). */
  sharePercent: number;
}

export interface AiReferralSeries {
  source: AiReferralSource;
  points: { date: string; value: number }[];
}

export interface AiReferralsDto {
  days: AiReferralPeriod;
  /** Premier et dernier jour (UTC, AAAA-MM-JJ) de la période affichée. */
  from: string;
  to: string;
  total: number;
  /** Total de la période précédente de même durée ; null s'il n'y a encore aucune donnée avant. */
  previousTotal: number | null;
  /** Variation en % par rapport à la période précédente ; null si non comparable (précédent nul ou absent). */
  changePercent: number | null;
  /** Les six assistants, dans l'ordre fixe, y compris à 0. */
  sources: AiReferralSourceRow[];
  /** Total par jour (jours sans visite à 0). */
  daily: { date: string; value: number }[];
  /** Courbes des assistants ayant des visites (les quatre premiers). */
  series: AiReferralSeries[];
  /** Au moins une ligne enregistrée pour ce site (toutes périodes). */
  hasData: boolean;
}

export interface AiReferralsResponse {
  link: AiReferralLink;
  data: AiReferralsDto;
}

export type AiReferralSyncStatus = "ok" | "error" | "not_configured" | "not_linked" | "not_found" | "archived";

export interface AiReferralSyncSummary {
  siteId: string;
  status: AiReferralSyncStatus;
  /** Jours lus et écrits. */
  daysSynced: number;
  /** Jours demandés. */
  daysRequested: number;
  visits: number;
  error?: string;
}
