import type { SearchDataEnd } from "@/lib/seo/autopilote/fin-donnees";
import type { RecommendationStatus } from "@/lib/seo/superviseur/types";

/**
 * Formes partagées de l'état des lieux entre l'API (`/api/seo/[siteId]/autopilote/rapports`) et l'écran.
 * Le JSON stocké en base est relu avec tolérance (`parseReportData`) : ces types décrivent ce qui sort, jamais ce qui est stocké.
 */

export const PUBLISH_STATES = ["NONE", "PR_OPEN", "MERGED", "FAILED", "SKIPPED"] as const;
export type PublishState = (typeof PUBLISH_STATES)[number];

export interface PublishDto {
  state: PublishState;
  /** Adresse http(s) de la pull request, sinon null. */
  prUrl: string | null;
  /** Message d'échec déjà masqué des secrets. */
  error: string | null;
  publishedAt: string | null;
}

/** Ligne de l'historique : sans chiffres ni Markdown. */
export interface ReportListItemDto {
  weekKey: string;
  generatedAt: string;
  fileName: string;
  publish: PublishDto;
}

export interface KeywordMoveView {
  query: string;
  from: number | null;
  to: number | null;
  delta: number | null;
}

export interface ReportView {
  siteName: string | null;
  domain: string | null;
  weekKey: string | null;
  generatedAt: string | null;
  period: { from: string; to: string } | null;
  /** Fin des données Search Console validée (`searchDataEndOf`) ; null pour un ancien rapport sans le champ ou une valeur illisible. */
  searchDataEnd: SearchDataEnd | null;
  health: { score: number | null; previous: number | null; errors: number | null; warnings: number | null } | null;
  search: { clicks: number | null; clicksPrevious: number | null; impressions: number | null; averagePosition: number | null } | null;
  ga4: { sessions: number | null; previous: number | null } | null;
  positions: { tracked: number | null; top3: number | null; top10: number | null; top100: number | null; visibilityDelta: number | null } | null;
  moves: { gains: KeywordMoveView[]; losses: KeywordMoveView[] } | null;
  recommendations: { status: RecommendationStatus; label: string; count: number; manualCount: number }[];
  actions: { at: string | null; type: string; typeLabel: string; message: string; prUrl: string | null }[];
  waiting: { title: string; reasonLabel: string; prUrl: string | null }[];
  manual: { title: string }[];
  alerts: { count: number; items: { title: string; severity: string; severityLabel: string }[] } | null;
  spend: {
    aiUsd: number | null;
    aiMonthUsd: number | null;
    dataForSeoUsd: number | null;
    dataForSeoMonthUsd: number | null;
    aiByMode: { mode: string; label: string; usd: number }[];
  } | null;
}

/** Rapport complet : chiffres relus, Markdown du fichier et état du versement. */
export interface ReportDetailDto {
  siteId: string;
  weekKey: string;
  generatedAt: string;
  fileName: string;
  publish: PublishDto;
  report: ReportView;
  markdown: string;
}
