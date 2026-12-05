/**
 * Contrat des routes d'API « Visibilité IA » (`/api/seo/[siteId]/visibilite-ia/…`) et des écrans. Types seuls, purs :
 * importables côté navigateur ET côté serveur. Les dates sont des chaînes ISO 8601.
 */
import type { CitedDomainsSummary, MentionKind, ModelBrandInsight, ModelScore, ScoreSummary, Sentiment, ShareOfVoiceRow, VisibilityQuote, VisibilitySource, VisibilityTrend } from "./types";
import type { PromptSuggestion } from "./prompt-generator";

export interface VisibilityPromptDto {
  id: string;
  text: string;
  active: boolean;
  origin: "manual" | "keyword";
  /** Profil de l'internaute (« Je suis … » ajouté à la question) ; null = aucun. */
  persona: string | null;
  createdAt: string;
}

export interface VisibilityModelDto {
  id: string;
  label: string;
}

export type VisibilityRunState = "RUNNING" | "DONE" | "STOPPED" | "FAILED";

export interface VisibilityRunDto {
  id: string;
  date: string;
  state: VisibilityRunState;
  models: string[];
  /** Couples (invite × modèle) prévus / déjà obtenus avec succès / en échec. */
  total: number;
  succeeded: number;
  failed: number;
  estimatedCostUsd: number;
  costUsd: number;
  /** Message français de la dernière interruption, nul sinon. */
  message: string | null;
  /** Vrai si le relevé peut être repris (arrêté, en échec ou orphelin après un redémarrage). */
  resumable: boolean;
  /** Coût estimé (par excès) des réponses manquantes, pour afficher un devis de reprise ; null si rien ne manque. */
  resumeEstimateUsd: number | null;
  /** Vrai pendant qu'une exécution de ce processus peut être annulée. */
  cancellable: boolean;
}

export interface VisibilityResultDto {
  id: string;
  runId: string;
  promptId: string;
  promptText: string;
  model: string;
  state: "OK" | "FAILED";
  error: string | null;
  cited: boolean;
  kind: MentionKind;
  sourceRank: number | null;
  /** Rang de la marque dans le texte (1 = nommée en premier) ; null = non citée dans le texte ou relevé ancien. */
  brandRank: number | null;
  /** Tonalité ESTIMÉE ; null = marque non citée dans le texte ou relevé ancien. */
  sentiment: Sentiment | null;
  /** Texte brut non fiable : à afficher comme du texte, jamais comme du HTML. */
  excerpt: string;
  sources: VisibilitySource[];
  competitors: { domain: string; kind: Exclude<MentionKind, "none">; sourceRank: number | null }[];
}

export interface VisibilityHistoryPoint {
  runId: string;
  date: string;
  percent: number | null;
}

/** Cellule du tableau invite × modèle, avec de quoi ouvrir le détail. */
export interface VisibilityMatrixRow {
  promptId: string;
  promptText: string;
  active: boolean;
  cells: {
    model: string;
    state: "cited" | "not_cited" | "failed" | "pending";
    kind: MentionKind;
    sourceRank: number | null;
    brandRank: number | null;
    sentiment: Sentiment | null;
    resultId: string | null;
    /** Motif de l'échec (state « failed »), en français ; absent sinon. */
    error?: string | null;
  }[];
}

/** Tout ce que lit l'écran en une requête (`GET visibilite-ia`). */
export interface VisibilityOverviewDto {
  site: { id: string; domain: string; archived: boolean };
  ai: { configured: boolean; message: string | null };
  models: VisibilityModelDto[];
  prompts: VisibilityPromptDto[];
  maxPrompts: number;
  /** Relevé affiché (le dernier avec des réponses) et celui d'avant. */
  run: VisibilityRunDto | null;
  previousRun: VisibilityRunDto | null;
  /** Relevé en cours ou interrompu, s'il existe (barre de progression, bouton « Reprendre »). */
  activeRun: VisibilityRunDto | null;
  overall: ScoreSummary;
  byModel: ModelScore[];
  /** Rang moyen de la marque et tonalités estimées, par modèle (relevé affiché). */
  brandInsights: ModelBrandInsight[];
  trend: VisibilityTrend;
  history: VisibilityHistoryPoint[];
  matrix: VisibilityMatrixRow[];
  shareOfVoice: ShareOfVoiceRow[];
  /** Concurrents suivis du site (domaines). */
  competitors: string[];
  /** Sites cités en source par les IA (réponses OK des derniers relevés) : où obtenir une mention. */
  citedDomains: CitedDomainsSummary;
}

/** Devis d'un relevé (`GET visibilite-ia/devis`). `block` : pourquoi il ne peut pas partir. */
export interface VisibilityQuoteDto {
  quote: VisibilityQuote;
  block: { code: string; message: string } | null;
}

/** Détail d'une réponse (`GET visibilite-ia/reponses/[resultId]`). */
export interface VisibilityResultDetailDto {
  result: VisibilityResultDto;
  runDate: string;
}

/** Corps de `POST visibilite-ia/releves`. `maxCostUsd` : le devis que l'utilisateur a vu. */
export interface StartRunBody {
  maxCostUsd?: number;
  /** Reprise d'un relevé interrompu au lieu d'en créer un. */
  resumeRunId?: string;
}

export interface ImportPromptsResult {
  added: number;
  skippedDuplicates: number;
  skippedNoRoom: number;
  prompts: VisibilityPromptDto[];
}

/** Propositions d'invites (`POST visibilite-ia/invites/generer`) : rien n'est écrit. */
export interface PromptSuggestionsDto {
  suggestions: PromptSuggestion[];
  /** Place restante sous le plafond. */
  room: number;
  maxPrompts: number;
  skippedDuplicates: number;
  skippedNoRoom: number;
}

/** Corps de `POST visibilite-ia/invites/lot`. */
export interface BatchPromptItem {
  text: string;
  origin?: "manual" | "keyword";
  persona?: string | null;
}
