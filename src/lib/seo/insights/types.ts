/** Types des « Points d'attention » (constats automatiques en tête de la vue d'ensemble d'un site). */

export type InsightSeverity = "critical" | "warning" | "info";

export interface Insight {
  /** Identifiant stable de la règle (ex. « brand-clicks-drop »). */
  id: string;
  severity: InsightSeverity;
  title: string;
  /** Le chiffre à retenir (ex. « −90 % »). */
  figure: string;
  /** Texte de la période observée. */
  period: string;
  /** Phrase d'action proposée. */
  action: string;
  /** Écran qui permet d'agir. */
  href: string;
  hrefLabel: string;
}

/** Constat avant tri : `magnitude` (ampleur ramenée entre 0 et 1) sert à départager deux constats de même gravité (jamais exposée). */
export interface InsightCandidate extends Insight {
  magnitude: number;
}

/** Cumuls Search Console d'une période. */
export interface GscTotals {
  clicks: number;
  impressions: number;
  /** Σ (position × impressions) : la position moyenne est positionSum / impressions. */
  positionSum: number;
}

export interface BrandClicksInput {
  /** Termes de marque normalisés (minuscules, sans accents) ; vide = règle sans objet. */
  clicksCurrent: number;
  clicksPrevious: number;
}

export interface PageSample {
  page: string;
  clicks: number;
  impressions: number;
  /** Position moyenne dans Google sur la période. */
  position: number;
}

export interface PageExit {
  page: string;
  previousPosition: number;
  position: number;
  previousImpressions: number;
}

export interface KeywordExit {
  query: string;
  previousPosition: number;
  /** null = hors du top 100 au dernier relevé. */
  position: number | null;
  /** Appareil du relevé d'où viennent ces deux positions. */
  device?: "desktop" | "mobile";
}

export interface AuditInput {
  healthScore: number | null;
  optimizationScore: number | null;
  warningCount: number;
  errorCount: number;
  /** AAAA-MM-JJ du dernier audit réussi. */
  finishedOn: string | null;
}

export interface SourcesInput {
  gsc: boolean;
  ga4: boolean;
  umami: boolean;
}

/** Liens vers les écrans d'action. */
export interface InsightLinks {
  queries: string;
  pages: string;
  searchConsole: string;
  positions: string;
  audit: string;
  settings: string;
}

export interface InsightsInput {
  /** null = lecture impossible ou sans objet : la règle est ignorée. */
  brand: BrandClicksInput | null;
  /** Pages sans clic placées très haut (période courante). */
  topNoClick: PageSample[] | null;
  /** Totaux du site entier, période courante et précédente. */
  siteTotals: { current: GscTotals; previous: GscTotals } | null;
  pageExits: PageExit[] | null;
  keywordExits: KeywordExit[] | null;
  audit: AuditInput | null;
  sources: SourcesInput;
  links: InsightLinks;
}
