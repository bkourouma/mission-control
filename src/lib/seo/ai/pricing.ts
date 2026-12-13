import { roundUsd } from "@/lib/dataforseo/config";

/** Tarifs d'un modèle, en dollars par million de jetons. */
export interface ModelPrice {
  inputPerMillion: number;
  outputPerMillion: number;
  /** Jetons d'entrée relus dans le cache du fournisseur. */
  cacheReadPerMillion: number;
}

/**
 * Table des tarifs par identifiant de modèle OpenRouter. Pour ajouter un modèle, ajouter une ligne.
 * Le modèle « pro » n'a pas de tarif de cache publié : on retient prudemment le prix d'entrée plein.
 */
export const MODEL_PRICES: Record<string, ModelPrice> = {
  "deepseek/deepseek-v4.1-flash-1017": { inputPerMillion: 0.3, outputPerMillion: 1.2, cacheReadPerMillion: 0.006 },
  "deepseek/deepseek-v4-pro-0813": { inputPerMillion: 1.32, outputPerMillion: 3.96, cacheReadPerMillion: 1.32 },
  // Tarifs vérifiés le 2026-12-12 sur la liste publique OpenRouter.
  "anthropic/claude-sonnet-5.5": { inputPerMillion: 2, outputPerMillion: 10, cacheReadPerMillion: 0.1 },
  "anthropic/claude-haiku-5.5": { inputPerMillion: 0.1, outputPerMillion: 0.5, cacheReadPerMillion: 0.01 },
};

export interface ResolvedModelPrice extends ModelPrice {
  /** Faux quand le modèle n'est pas dans la table (tarif le plus élevé retenu par prudence). */
  known: boolean;
}

export function getModelPrice(model: string): ResolvedModelPrice {
  const price = Object.prototype.hasOwnProperty.call(MODEL_PRICES, model) ? MODEL_PRICES[model] : undefined;
  if (price) return { ...price, known: true };
  const all = Object.values(MODEL_PRICES);
  return {
    inputPerMillion: Math.max(...all.map((p) => p.inputPerMillion)),
    outputPerMillion: Math.max(...all.map((p) => p.outputPerMillion)),
    cacheReadPerMillion: Math.max(...all.map((p) => p.cacheReadPerMillion)),
    known: false,
  };
}

export interface TokenCounts {
  inputTokens: number;
  outputTokens: number;
  /** Part de `inputTokens` lue dans le cache. */
  cachedTokens: number;
}

/** Coût calculé d'un appel (6 décimales). */
export function computeCostUsd(model: string, tokens: TokenCounts): number {
  const price = getModelPrice(model);
  const input = Math.max(0, tokens.inputTokens);
  const cached = Math.min(Math.max(0, tokens.cachedTokens), input);
  const output = Math.max(0, tokens.outputTokens);
  const usd =
    ((input - cached) * price.inputPerMillion + cached * price.cacheReadPerMillion + output * price.outputPerMillion) / 1e6;
  return roundUsd(usd);
}

/** Nombre de caractères par jeton retenu pour estimer l'entrée (prudent : on surestime les jetons). */
export const CHARS_PER_TOKEN_ESTIMATE = 2.5;

/** Estimation de jetons d'entrée à partir d'un nombre de caractères (par excès). */
export function estimateInputTokens(inputChars: number): number {
  return Math.ceil(Math.max(0, inputChars) / CHARS_PER_TOKEN_ESTIMATE);
}

/**
 * Taille d'entrée (caractères) retenue pour l'estimation d'un appel : somme des blocs `system` et du message.
 * Même calcul que le contrôle du plafond du client IA : un devis affiché avant l'appel reprend donc la même estimation.
 */
export function callInputChars(call: { system: readonly { text: string }[]; user: string }): number {
  return call.system.reduce((sum, b) => sum + b.text.length, 0) + call.user.length;
}

/** Coût maximal estimé d'un appel avant envoi : entrée au prix plein (sans réduction de cache) + sortie au plafond. */
export function estimateMaxCostUsd(model: string, input: { inputChars: number; maxOutputTokens: number }): number {
  return computeCostUsd(model, {
    inputTokens: estimateInputTokens(input.inputChars),
    outputTokens: Math.max(0, input.maxOutputTokens),
    cachedTokens: 0,
  });
}
