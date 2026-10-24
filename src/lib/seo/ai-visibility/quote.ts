/** Devis d'un relevé de « Visibilité IA » : calcul avant tout appel et obstacles éventuels. Fonctions pures. */
import { estimateCallCostUsd, isKnownCostModel, modelLabel, UNKNOWN_MODEL_COST_USD } from "./models";
import type { QuoteBlock, VisibilityQuote } from "./types";

/** Obstacle possible : ceux du contrat, plus `cost_changed` (le devis a augmenté depuis la confirmation de l'utilisateur). */
export type QuoteBlockOrChanged = QuoteBlock | { code: "cost_changed"; message: string };

const EPSILON = 1e-9;

/** Arrondi par excès au centime (le bruit des flottants est écarté avant). */
function ceilToCent(usd: number): number {
  return Math.ceil(Math.round(usd * 1e6) / 1e4) / 100;
}

export function formatQuoteUsd(n: number): string {
  const v = Number.isFinite(n) ? n : 0;
  return `${v.toFixed(2).replace(".", ",")} $`;
}

export function buildQuote(input: { prompts: number; models: string[]; remainingUsd: number | null }): VisibilityQuote {
  const prompts = Number.isFinite(input.prompts) ? Math.max(0, Math.floor(input.prompts)) : 0;
  const perCallUsd: Record<string, number> = {};
  let perPrompt = 0;
  const unknownModels: string[] = [];
  for (const model of input.models) {
    const cost = estimateCallCostUsd(model);
    perCallUsd[model] = cost;
    perPrompt += cost;
    if (!isKnownCostModel(model) && !unknownModels.includes(model)) unknownModels.push(model);
  }
  const calls = prompts * input.models.length;
  const totalUsd = calls > 0 ? Math.max(0.01, ceilToCent(perPrompt * prompts)) : 0;
  return { prompts, models: [...input.models], calls, perCallUsd, totalUsd, remainingUsd: input.remainingUsd, unknownModels };
}

/** Phrase de signalement des modèles dont le coût n'est pas répertorié, ou null s'il n'y en a pas. */
export function describeUnknownModels(quote: VisibilityQuote): string | null {
  const list = quote.unknownModels ?? [];
  if (list.length === 0) return null;
  const labels = list.map(modelLabel).join(", ");
  return `Le coût de ${labels} n'est pas répertorié : l'estimation est volontairement haute (${formatQuoteUsd(UNKNOWN_MODEL_COST_USD)} par réponse) ; le coût réel sera celui facturé par OpenRouter.`;
}

export function checkQuote(input: {
  quote: VisibilityQuote;
  configured: boolean;
  maxCostUsd?: number;
}): QuoteBlockOrChanged | null {
  const { quote, configured, maxCostUsd } = input;
  if (quote.prompts <= 0) {
    return { code: "no_prompts", message: "Ajoutez au moins une invite active avant de lancer un relevé." };
  }
  if (quote.models.length === 0) {
    return { code: "no_models", message: "Aucun modèle n'est configuré pour le relevé de visibilité." };
  }
  if (!configured) {
    return {
      code: "not_configured",
      message: "L'IA n'est pas configurée : ajoutez la clé OPENROUTER_API_KEY pour lancer un relevé.",
    };
  }
  if (quote.remainingUsd !== null && quote.totalUsd > quote.remainingUsd + EPSILON) {
    return {
      code: "cap_reached",
      message: `Ce relevé est estimé à ${formatQuoteUsd(quote.totalUsd)}, mais il ne reste que ${formatQuoteUsd(Math.max(0, quote.remainingUsd))} sur le plafond mensuel d'IA. Vous pouvez l'ajuster dans Paramètres › IA.`,
    };
  }
  // Un montant confirmé illisible (NaN) est traité comme un coût changé : on ne laisse jamais passer par défaut.
  if (maxCostUsd !== undefined && (!Number.isFinite(maxCostUsd) || maxCostUsd + EPSILON < quote.totalUsd)) {
    const before = Number.isFinite(maxCostUsd) ? formatQuoteUsd(maxCostUsd) : "un montant inconnu";
    return {
      code: "cost_changed",
      message: `Le coût estimé a changé (${formatQuoteUsd(quote.totalUsd)} au lieu de ${before}). Relisez le devis puis confirmez à nouveau.`,
    };
  }
  return null;
}
