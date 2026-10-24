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
  paraphrases?: ParaphrasedPassage[];           // phase 3 : reformulations probables (absent des anciens relevés)
  paraphraseAnalysis?: ParaphraseAnalysis;      // phase 3 : état de la recherche de reformulations (absent des anciens relevés)
}

export interface OriginalityRun {
  id: string; documentId: string; createdAt: string; contentHash: string;
  costUsd: number; fromCache: boolean; stale: boolean; report: OriginalityReport;
}

export interface OriginalityQuote { pagesToRead: number; serpCached: boolean; estimatedCostUsd: number; siteDocuments: number; }
export const ORIGINALITY_SERVICE = "originality_serp"; // code de dépense DataForSEO (SERP top 10 du mot-clé)

// ---------------------------------------------------------------------------------------------------------------------
// Phase 3 (lot 0) : AJOUTS au contrat (les exports ci-dessus ne changent pas). Paraphrase par IA (lot 2) et réécriture
// anti-reprise (lot 1) s'y conforment sans le modifier.
// ---------------------------------------------------------------------------------------------------------------------
export const PARAPHRASE_MIN_CONFIDENCE = 70;
export const PARAPHRASE_MAX_PAIRS = 30;
export const REWRITE_MAX_PASSAGES = 10;
export const REWRITE_USAGE = "rewrite"; // usage IA (AI_USAGES)
export const PARAPHRASE_USAGE = "paraphrase"; // usage IA (AI_USAGES)

export interface ParaphrasedPassage {
  start: number; end: number;      // offsets UTF-16 dans htmlToText(contenu), comme CopiedPassage
  wordCount: number;
  sourceId: string;                // OriginalitySource.id
  excerpt: string;                 // extrait de la source (≤ EXCERPT_MAX)
  confidence: number;              // 0-100 entier, ≥ PARAPHRASE_MIN_CONFIDENCE
}
export interface ParaphraseAnalysis { checked: boolean; pairsJudged: number; costUsd: number; message: string | null; }
// OriginalityReport reçoit deux champs OPTIONNELS (anciens relevés valides) :
//   paraphrases?: ParaphrasedPassage[];  paraphraseAnalysis?: ParaphraseAnalysis;
// (schemas.ts : mêmes champs, optionnels en zod, aucun changement de migration : le rapport est du JSON)

export interface RewriteProposal {
  passageIndex: number;            // index dans report.passages
  start: number; end: number;      // du passage
  original: string;                // texte du passage (htmlToText(...).slice(start, end))
  rewritten: string;               // texte brut proposé
  stillCopied: boolean;            // vrai si la proposition reprend encore ≥ MIN_COPIED_RUN_WORDS mots de la source
  note: string | null;             // remarque en français (ex. « Le mot-clé a été conservé. »)
}
export interface RewriteQuoteView { passages: number; estimatedCostUsd: number; }
export interface RewriteResult { proposals: RewriteProposal[]; costUsd: number; }
