/**
 * Contrat partagé du score d'originalité (lots 0 à 3). Ne pas modifier sans accord du superviseur : les lots 1 (moteur),
 * 2 (service) et 3 (interface) en dépendent.
 */
export const SHINGLE_SIZE = 6;
export const MIN_COPIED_RUN_WORDS = 8;
export const MAX_SOURCES = 10 + 25; // 10 concurrents + 25 autres textes du site
export const SCORE_THRESHOLDS = { good: 85, watch: 60 } as const;
export const MAX_HISTORY = 10;
export const EXCERPT_MAX = 300;

export type OriginalitySourceKind = "COMPETITOR" | "SITE_DOCUMENT";
export type OriginalityLevel = "good" | "watch" | "low";

export interface OriginalitySource {
  id: string;               // identifiant stable dans le relevé (s1, s2…)
  kind: OriginalitySourceKind;
  label: string;            // titre de la page ou du texte
  url: string | null;       // URL concurrent, null pour un texte du site
  documentId: string | null;// texte du site
  position: number | null;  // rang Google du concurrent
  wordCount: number;
}

export interface CopiedPassage {
  start: number;            // décalage UTF-16 dans le texte brut du document (htmlToText)
  end: number;
  wordCount: number;
  sourceId: string;         // OriginalitySource.id
  excerpt: string;          // extrait borné de la source
}

export interface RepeatedPassage { start: number; end: number; wordCount: number; occurrences: number; }

export interface OriginalityReport {
  score: number;            // 0-100 entier
  level: OriginalityLevel;
  wordCount: number;
  copiedWordCount: number;
  sources: OriginalitySource[];       // seulement celles qui ont une correspondance + total en sourcesCompared
  sourcesCompared: number;
  passages: CopiedPassage[];
  repeats: RepeatedPassage[];
  failures: { url: string; reason: string }[];  // pages concurrentes illisibles (français)
}

export interface OriginalityRun {
  id: string; documentId: string; createdAt: string; contentHash: string;
  costUsd: number; fromCache: boolean; stale: boolean; report: OriginalityReport;
}

export interface OriginalityQuote { pagesToRead: number; serpCached: boolean; estimatedCostUsd: number; siteDocuments: number; }
export const ORIGINALITY_SERVICE = "originality_serp"; // code de dépense DataForSEO (SERP top 10 du mot-clé)
