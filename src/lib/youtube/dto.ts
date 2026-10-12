/** YouTube — formes des réponses de l'API du dashboard (partagées serveur / navigateur) et libellés français. */
import type { ContentSplitRow, Finding, LaunchVerdict, MonetizationTier, OutlierTier, Projection, RetentionDrop, RetentionPoint, VideoFormat, YtRange, YtSeriesPoint, YtTotals, YtWindow, DubLanguage } from "@/lib/youtube/core";

export interface ChannelCardDto {
  id: string;
  kind: "OWNED" | "COMPETITOR";
  channelId: string;
  title: string;
  handle: string | null;
  thumbnailUrl: string | null;
  subscriberCount: number;
  viewCount: number;
  videoCount: number;
  status: "ACTIVE" | "ERROR" | "NEEDS_REAUTH";
  lastError: string | null;
  lastSyncAt: string | null;
  isDemo: boolean;
  competitorOfId: string | null;
  /** Abonnés gagnés sur 30 jours d'après les relevés quotidiens (null tant qu'on n'a pas assez d'historique). */
  subs30: number | null;
  uploads30: number;
  /** Vues médianes des 30 dernières vidéos sorties de la phase de lancement. */
  medianViews: number | null;
  lastVideo: { videoId: string; title: string; publishedAt: string } | null;
}

export interface IdeaDto {
  id: string;
  source: "COMPETITOR" | "COMMENT" | "SEARCH" | "MANUAL";
  title: string;
  detail: string | null;
  url: string | null;
  score: number;
  status: "NEW" | "PLANNED" | "DISMISSED";
  cardId: string | null;
  channelRef: string | null;
  createdAt: string;
}

export interface YoutubeOverviewDto {
  /** GOOGLE_CLIENT_ID / SECRET présents : on peut relier une chaîne. */
  oauthReady: boolean;
  apiKey: boolean;
  owned: ChannelCardDto[];
  competitors: ChannelCardDto[];
  ideas: IdeaDto[];
}

export interface LaunchState {
  ageHours: number;
  /** Dernier repère atteint (1, 6, 24 ou 48 h) et comparaison aux vidéos précédentes à ce même âge. */
  checkpoint: number | null;
  verdict: LaunchVerdict | null;
  ratio: number | null;
}

export interface VideoRowDto {
  id: string;
  videoId: string;
  title: string;
  thumbnailUrl: string | null;
  publishedAt: string;
  format: VideoFormat;
  durationSec: number;
  views: number;
  likes: number;
  comments: number;
  outlier: number | null;
  tier: OutlierTier | null;
  impressions: number | null;
  ctr: number | null;
  avgViewPercent: number | null;
  subscribersGained: number | null;
  launch: LaunchState | null;
  /** Points à corriger repérés par le diagnostic (niveau « bad »). */
  issues: number;
}

export interface ReachSummary {
  impressions: number;
  ctr: number | null;
  previousImpressions: number;
  previousCtr: number | null;
  /** Premier jour pour lequel on a des impressions (l'historique ne remonte qu'à 30 jours avant la connexion). */
  since: string | null;
}

export interface CompetitorCompareRow {
  id: string;
  title: string;
  handle: string | null;
  thumbnailUrl: string | null;
  subscriberCount: number;
  subs30: number | null;
  uploads30: number;
  medianViews: number | null;
  isYou: boolean;
}

export interface ChannelDetailDto {
  channel: ChannelCardDto & { canPublish: boolean; lastAnalyticsAt: string | null; lastReachAt: string | null };
  range: YtRange;
  /** Absent tant que YouTube Analytics n'a rien livré (chaîne concurrente, ou synchro pas encore faite). */
  window: YtWindow | null;
  totals: YtTotals | null;
  previous: YtTotals | null;
  series: YtSeriesPoint[];
  split: ContentSplitRow[];
  reach: ReachSummary | null;
  projections: Projection[];
  monetization: MonetizationTier[] | null;
  /** Abonnés relevés chaque jour (toutes les chaînes). */
  subscriberSeries: { day: string; subscribers: number }[];
  videos: VideoRowDto[];
  compare: CompetitorCompareRow[];
  fetchedAt: string;
}

export interface LabeledValue {
  key: string;
  label: string;
  views: number;
  minutes?: number;
}

export interface BreakdownsDto {
  traffic: LabeledValue[];
  searchTerms: LabeledValue[];
  suggestedBy: LabeledValue[];
  external: LabeledValue[];
  countries: LabeledValue[];
  devices: LabeledValue[];
  demographics: { age: string; female: number; male: number; other: number }[];
  subscribed: { subscribed: number; notSubscribed: number } | null;
  languageShares: Record<DubLanguage, number>;
  /** Parties que YouTube a refusées (non bloquant). */
  errors: string[];
  fetchedAt: string;
}

export interface LaunchCurve {
  points: { hours: number; views: number | null; baseline: number | null }[];
  checkpoints: { hours: number; views: number | null; baseline: number | null; verdict: LaunchVerdict | null; ratio: number | null }[];
  peers: number;
}

export interface VideoDetailDto {
  video: VideoRowDto & {
    description: string | null;
    minutesWatched: number | null;
    avgViewDurationSec: number | null;
    shares: number | null;
    hasTranscript: boolean;
    transcriptCues: number;
    dubbedLanguages: DubLanguage[];
    defaultLanguage: string | null;
    localizations: Record<string, { title?: string; description?: string }>;
  };
  channel: { id: string; title: string; handle: string | null; kind: "OWNED" | "COMPETITOR"; canPublish: boolean; isDemo: boolean };
  launch: LaunchCurve | null;
  retention: { curve: RetentionPoint[]; drops: RetentionDrop[]; hook: number | null; hookAt: number; fetchedAt: string | null } | null;
  reachSeries: { day: string; impressions: number; ctr: number }[];
  diagnosis: Finding[];
  breakdowns: Pick<BreakdownsDto, "traffic" | "countries" | "searchTerms" | "languageShares" | "errors"> | null;
}

export interface CommentDto {
  id: string;
  videoId: string;
  videoTitle: string | null;
  author: string;
  text: string;
  likes: number;
  replies: number;
  publishedAt: string;
  isQuestion: boolean;
}

// ─────────────────────────────────────────────────────────────
// Libellés
// ─────────────────────────────────────────────────────────────

export const TRAFFIC_LABEL: Record<string, string> = {
  YT_SEARCH: "Recherche YouTube",
  RELATED_VIDEO: "Vidéos suggérées",
  SUBSCRIBER: "Accueil et abonnements",
  BROWSE: "Accueil et abonnements",
  YT_CHANNEL: "Page de la chaîne",
  SHORTS: "Flux des Shorts",
  SHORTS_CONTENT_LINKS: "Liens depuis des Shorts",
  EXT_URL: "Sites et applis externes",
  NO_LINK_OTHER: "Accès direct ou inconnu",
  NO_LINK_EMBEDDED: "Lecteur intégré",
  NOTIFICATION: "Notifications",
  PLAYLIST: "Playlists",
  YT_PLAYLIST_PAGE: "Page de playlist",
  YT_OTHER_PAGE: "Autres pages YouTube",
  END_SCREEN: "Écrans de fin",
  ANNOTATION: "Fiches et annotations",
  CAMPAIGN_CARD: "Fiches de campagne",
  HASHTAGS: "Hashtags",
  SOUND_PAGE: "Pages de son",
  VIDEO_REMIXES: "Remix",
  LIVE_REDIRECT: "Redirection de live",
  ADVERTISING: "Publicité YouTube",
  PROMOTED: "Promotion",
  PRODUCT_PAGE: "Pages produit",
  IMMERSIVE_LIVE: "Live immersif",
};

export const DEVICE_LABEL: Record<string, string> = { MOBILE: "Mobile", DESKTOP: "Ordinateur", TABLET: "Tablette", TV: "Télévision", GAME_CONSOLE: "Console", UNKNOWN_PLATFORM: "Inconnu" };

export const AGE_LABEL: Record<string, string> = {
  "age13-17": "13-17 ans",
  "age18-24": "18-24 ans",
  "age25-34": "25-34 ans",
  "age35-44": "35-44 ans",
  "age45-54": "45-54 ans",
  "age55-64": "55-64 ans",
  "age65-": "65 ans et +",
};

export const IDEA_SOURCE_LABEL: Record<IdeaDto["source"], string> = { COMPETITOR: "Concurrent", COMMENT: "Commentaire", SEARCH: "Recherche YouTube", MANUAL: "Ajout manuel" };

export const TIER_LABEL: Record<OutlierTier, string> = { top: "Gros succès", good: "Au-dessus", normal: "Normale", weak: "En dessous" };
