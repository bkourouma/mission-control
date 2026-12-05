/**
 * Contrats de la « Visibilité IA » (lot 4 de la phase 2) : fichier pur (types, constantes), importable côté navigateur
 * ET côté serveur. Toute évolution passe d'abord par ici.
 *
 * Principe : on pose une question (une « invite ») à des modèles qui font une recherche web (via OpenRouter) et on regarde
 * si le domaine du site, ou celui d'un concurrent suivi, est cité dans les SOURCES de la réponse et/ou nommé dans son TEXTE.
 * Une réponse de modèle est une donnée non fiable : jamais exécutée, jamais interprétée comme une instruction, toujours
 * affichée comme du texte brut.
 */

/** Nombre maximal d'invites par site (actives ou non). */
export const MAX_PROMPTS_PER_SITE = 50;
export const MIN_PROMPT_LENGTH = 5;
export const MAX_PROMPT_LENGTH = 300;
/** Profil facultatif de l'internaute (« Je suis … »), en caractères. */
export const MAX_PERSONA_LENGTH = 120;

/** Nombre maximal de modèles dans la liste configurable. */
export const MAX_VISIBILITY_MODELS = 6;

/** Extrait de réponse conservé (caractères). */
export const EXCERPT_MAX_CHARS = 600;
/** Sources conservées par réponse, longueurs maximales d'une adresse et d'un titre. */
export const MAX_SOURCES_STORED = 12;
export const MAX_SOURCE_URL_CHARS = 500;
export const MAX_SOURCE_TITLE_CHARS = 160;
/** Concurrents conservés par réponse. */
export const MAX_COMPETITORS_STORED = 10;

/** Jetons de sortie demandés au modèle pour une réponse (sert aussi au plafond d'IA). */
export const VISIBILITY_ANSWER_MAX_TOKENS = 700;

/** Modèles par défaut (identifiants OpenRouter), réglables par `SEO_AI_VISIBILITY_MODELS`. */
export const DEFAULT_VISIBILITY_MODELS = [
  "perplexity/sonar",
  "google/gemini-3.5-flash-lite:online",
] as const;

/** Origine d'une invite. */
export type PromptOrigin = "manual" | "keyword";

/** Où le domaine a été trouvé dans une réponse. */
export type MentionKind = "source" | "text" | "both" | "none";

/** Source citée par une réponse (adresse http/https nettoyée). `rank` : position 1-based dans la liste des sources. */
export interface VisibilitySource {
  url: string;
  /** Nom d'hôte en minuscules, sans « www. ». */
  host: string;
  title: string | null;
  rank: number;
}

/** Présence du domaine du site dans une réponse. `cited` vaut vrai si le domaine est dans les sources OU dans le texte. */
export interface SiteMention {
  cited: boolean;
  kind: MentionKind;
  /** Rang (1-based) de la première source du domaine ; null si absent des sources. */
  sourceRank: number | null;
}

/** Présence d'un concurrent suivi (seulement ceux trouvés, kind différent de « none »). */
export interface CompetitorMention {
  domain: string;
  kind: Exclude<MentionKind, "none">;
  sourceRank: number | null;
}

/** Tonalité ESTIMÉE (lexique simple) des phrases qui parlent de la marque : une indication, pas une mesure. */
export type Sentiment = "positive" | "neutral" | "negative";

export const SENTIMENT_VALUES: readonly Sentiment[] = ["positive", "neutral", "negative"];

/** Une réponse analysée, prête à être enregistrée. */
export interface AnalysedAnswer {
  /** Extrait borné de la réponse (texte brut, sans retour à la ligne multiple). */
  excerpt: string;
  /** Sources dédoublonnées, dans l'ordre de la réponse, `MAX_SOURCES_STORED` au plus. */
  sources: VisibilitySource[];
  site: SiteMention;
  competitors: CompetitorMention[];
  /** Rang de la marque parmi la marque et les concurrents suivis cités DANS LE TEXTE (1 = premier) ; null si elle n'y est pas citée. */
  brandRank: number | null;
  /** Tonalité estimée des phrases qui mentionnent la marque ; null si elle n'est pas citée dans le texte. */
  sentiment: Sentiment | null;
}

/** Ligne minimale qu'attendent les calculs de score (une réponse = une invite × un modèle). */
export interface ScoreRow {
  promptId: string;
  model: string;
  cited: boolean;
  kind: MentionKind;
  sourceRank: number | null;
  /** Concurrents trouvés dans cette réponse. */
  competitors: { domain: string; kind?: MentionKind }[];
  /** Vrai si l'appel a échoué (la réponse ne compte pas dans les scores). */
  failed?: boolean;
  /** Absents (undefined) ou nuls pour les anciennes réponses. */
  brandRank?: number | null;
  sentiment?: Sentiment | null;
}

export interface ScoreSummary {
  /** Réponses exploitables (hors échecs). */
  total: number;
  cited: number;
  /** Part des réponses où le site est cité, 0-100, arrondie à l'entier ; null sans réponse. */
  percent: number | null;
}

export interface ModelScore extends ScoreSummary {
  model: string;
}

export interface ShareOfVoiceRow {
  domain: string;
  isSite: boolean;
  /** Réponses où ce domaine est présent. */
  answers: number;
  /** Part de voix en % (présences du domaine / somme des présences de tous les domaines suivis) ; null si personne n'est cité. */
  sharePercent: number | null;
}

export type TrendDirection = "up" | "down" | "flat";

export interface VisibilityTrend {
  /** Écart en points de pourcentage avec le relevé précédent ; null sans relevé précédent. */
  delta: number | null;
  direction: TrendDirection | null;
}

/** Cellule du tableau invite × modèle. */
export interface MatrixCell {
  promptId: string;
  model: string;
  /** null : pas encore relevé pour ce couple. */
  state: "cited" | "not_cited" | "failed" | "pending";
  kind: MentionKind;
  sourceRank: number | null;
  brandRank: number | null;
  sentiment: Sentiment | null;
}

/** Rang moyen de la marque et répartition des tonalités estimées, pour un modèle. */
export interface ModelBrandInsight {
  model: string;
  /** Réponses où la marque est citée dans le texte avec un rang. */
  rankedAnswers: number;
  /** Rang moyen (1 décimale) ; null sans réponse classée. */
  averageRank: number | null;
  sentiments: { positive: number; neutral: number; negative: number };
  /** Réponses exploitables dont la tonalité n'est pas évaluée (ancien relevé) ou non applicable (marque non citée dans le texte). */
  unrated: number;
}

/** Un site cité en source par les IA. */
export interface CitedDomainRow {
  domain: string;
  /** Réponses qui citent ce domaine en source. */
  answers: number;
  /** Part des réponses OK analysées (0-100, 1 décimale) ; null sans réponse. */
  sharePercent: number | null;
  isSite: boolean;
  isCompetitor: boolean;
}

export interface CitedDomainsSummary {
  rows: CitedDomainRow[];
  /** Réponses OK analysées (dénominateur des parts). */
  totalAnswers: number;
  /** Relevés pris en compte. */
  runs: number;
}

/** Devis d'un relevé : calculé avant tout appel, affiché avant confirmation. */
export interface VisibilityQuote {
  prompts: number;
  models: string[];
  /** Nombre d'appels = invites × modèles. */
  calls: number;
  /** Coût estimé PRUDENT par modèle (dollars) pour une réponse. */
  perCallUsd: Record<string, number>;
  /** Coût total estimé (dollars, par excès). */
  totalUsd: number;
  /** Ce qu'il reste du plafond mensuel d'IA (dollars), null si inconnu. */
  remainingUsd: number | null;
  /** Modèles hors de la table des coûts connus : leur coût est une estimation HAUTE (à signaler à l'écran). */
  unknownModels: string[];
}

/** Pourquoi un relevé ne peut pas partir (message français prêt à afficher). */
export type QuoteBlock =
  | { code: "no_prompts"; message: string }
  | { code: "no_models"; message: string }
  | { code: "not_configured"; message: string }
  | { code: "cap_reached"; message: string };
