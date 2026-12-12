import type { z } from "zod";

/**
 * Contrat du client IA (OpenRouter, API compatible OpenAI). Types seuls, sans dépendance serveur :
 * ils servent au client (`client.ts`), au compteur de dépense (`spend.ts`) et aux écrans.
 */

/** Modèle par défaut (identifiant OpenRouter) ; réglable par la variable `SEO_AI_MODEL`. */
export const DEFAULT_AI_MODEL = "deepseek/deepseek-v4.1-flash-1017";

/** Plafond mensuel de dépense IA par défaut (dollars), commun à tous les sites. */
export const DEFAULT_AI_MONTHLY_CAP_USD = 30;

/** Plafond maximal accepté pour le réglage (garde-fou contre une saisie aberrante). */
export const MAX_AI_MONTHLY_CAP_USD = 1000;

/**
 * Nombre maximal de tentatives (appels payants) d'un appel structuré `aiComplete` : l'appel, plus une nouvelle tentative si la réponse
 * n'a pas le format attendu ou si elle est tronquée alors que le raisonnement pouvait encore être réduit. Source unique : la boucle du
 * client et tous les devis affichés avant un appel payant s'y réfèrent, pour que le devis reste un vrai majorant.
 */
export const AI_COMPLETE_MAX_ATTEMPTS = 2;

/** Niveau de raisonnement demandé au modèle (`reasoning.effort`), avant adaptation à ce que le modèle accepte. */
export type AiEffort = "low" | "medium" | "high";

/** Usage d'un appel : sert à la ventilation de la dépense (colonne `SeoAiSpend.usage`). */
export const AI_USAGES = ["brief", "topics", "article", "command", "titles", "optimize", "visibility", "report", "rewrite", "paraphrase", "chat", "other"] as const;
export type AiUsage = (typeof AI_USAGES)[number];

/**
 * Bloc du message `system`. Les blocs `stable` (fiche du site, brief) sont placés en tête et concaténés dans cet ordre,
 * sans aucune valeur variable (date, identifiant) : le cache automatique du fournisseur repose sur un préfixe identique.
 */
export interface AiSystemBlock {
  text: string;
  stable?: boolean;
}

/** Paramètres communs à tous les appels. */
export interface AiCallOptions {
  usage: AiUsage;
  system: AiSystemBlock[];
  /** Message de l'utilisateur ; le texte venu du web ou d'un tiers y est délimité comme DONNÉE, jamais comme instruction. */
  user: string;
  /**
   * Niveau de raisonnement souhaité (« medium » à défaut). Il est ramené au niveau accepté par le modèle le plus proche, vers le
   * bas (voir `reasoning.ts`) : pour le modèle par défaut, « medium » devient « low ».
   */
  effort?: AiEffort;
  /**
   * Réglage du raisonnement, à la place de `effort` :
   * - `"off"` : coupé si le modèle le permet, sinon son effort le plus bas (raisonnement obligatoire, modèle inconnu) ;
   * - `"lowest"` : actif, à l'effort le plus bas que le modèle accepte.
   * Absent : `effort` s'applique. Aucun budget en jetons n'est jamais envoyé (voir `reasoning.ts`).
   */
  reasoning?: "off" | "lowest";
  /** Plafond de jetons de sortie (raisonnement compris) ; sert aussi à l'estimation du coût maximal. */
  maxOutputTokens?: number;
  /** Modèle, à défaut `SEO_AI_MODEL` puis `DEFAULT_AI_MODEL`. */
  model?: string;
  /** Rattachements de la dépense. */
  siteId?: string;
  documentId?: string;
  signal?: AbortSignal;
}

/** Appel à sortie structurée : le schéma zod valide la réponse et fournit le schéma JSON (`response_format`). */
export interface AiCompleteOptions<T> extends AiCallOptions {
  schemaName: string;
  schema: z.ZodType<T>;
}

/** Jetons et coût d'un appel. */
export interface AiUsageReport {
  inputTokens: number;
  outputTokens: number;
  /** Part de `inputTokens` lue dans le cache. */
  cachedTokens: number;
  costUsd: number;
  costSource: "reported" | "computed";
}

export interface AiCompleteResult<T> {
  data: T;
  usage: AiUsageReport;
  model: string;
  /** Vrai si la sortie a atteint le plafond de jetons (réponse tronquée mais valide). */
  truncated: boolean;
}

/** Fin d'un flux : texte complet, jetons, coût. */
export interface AiStreamResult {
  text: string;
  usage: AiUsageReport;
  model: string;
  truncated: boolean;
  /** Motif de fin envoyé par le fournisseur (`stop`, `length`…), nul s'il n'en a envoyé aucun. */
  finishReason?: string | null;
  /** Jetons de raisonnement rapportés (`usage.completion_tokens_details.reasoning_tokens`), quand le fournisseur les donne. */
  reasoningTokens?: number;
}

/** Flux de texte : on itère sur les fragments ; `result()` donne le bilan une fois le flux terminé. */
export interface AiTextStream extends AsyncIterable<string> {
  result(): Promise<AiStreamResult>;
}

export type AiErrorCode =
  | "not_configured" // pas de clé
  | "cap_reached" // plafond mensuel atteint (ou qui serait dépassé par l'appel)
  | "auth" // 401 : clé refusée
  | "credit" // 402 : crédit OpenRouter épuisé
  | "refused" // 403 modération ou refus du modèle
  | "bad_request" // 400
  | "timeout" // 408 ou délai dépassé
  | "rate_limited" // 429
  | "server" // 5xx
  | "network" // réseau
  | "invalid_output" // JSON invalide ou non conforme après une nouvelle tentative
  | "aborted"; // annulé par l'appelant

/** Ligne de dépense à enregistrer après un appel. */
export interface AiSpendEntry {
  month: string; // AAAA-MM (UTC)
  usage: AiUsage;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  costUsd: number;
  costSource: "reported" | "computed";
  generationId?: string | null;
  documentId?: string | null;
  siteId?: string | null;
}

/** Accès au compteur de dépense (injectable dans les tests). Implémentation Prisma : `spend.ts`. */
export interface AiSpendLedger {
  /** Dépense IA du mois AAAA-MM, en dollars. */
  monthTotal(month: string): Promise<number>;
  /** Plafond mensuel en dollars. */
  getCap(): Promise<number>;
  record(entry: AiSpendEntry): Promise<void>;
}

/** État du client : clé présente ou non, modèle utilisé. Jamais la clé. */
export interface AiState {
  configured: boolean;
  model: string;
  /** Message français à afficher quand `configured` est faux ; nul sinon. */
  message: string | null;
}

export type AiSpendLevel = "ok" | "warning" | "reached";

/** Dépense IA d'un mois, pour les écrans. */
export interface AiSpendStatus {
  month: string;
  spentUsd: number;
  capUsd: number;
  remainingUsd: number;
  /** warning dès 80 % du plafond, reached à 100 %. */
  level: AiSpendLevel;
  callCount: number;
  /** Dépense du mois par usage. */
  byUsage: Record<string, number>;
}

/** Source web citée par un modèle « à recherche web » (URL http/https, titre éventuel). */
export interface AiWebCitation {
  url: string;
  title: string | null;
}

/** Paramètres d'une recherche web : mêmes que les autres appels (texte libre, sans schéma). */
export interface AiSearchOptions extends AiCallOptions {
  /** La file durable réserve elle-même le coût et réconcilie les envois ambigus. */
  retryTransientErrors?: boolean;
  /**
   * Plancher de coût (USD) appliqué quand le fournisseur ne rapporte pas le coût : les frais de recherche web ne sont
   * pas inclus dans le calcul par jetons. Jamais appliqué à un coût rapporté. Valeur invalide ou négative : ignorée.
   */
  minCostUsd?: number;
}

/** Résultat d'une recherche web : texte, sources citées, jetons et coût (frais de recherche compris si rapportés). */
export interface AiSearchResult {
  text: string;
  citations: AiWebCitation[];
  usage: AiUsageReport;
  model: string;
  truncated: boolean;
}
