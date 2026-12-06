/** Devis et garde-fous de coût de la réécriture. Fonctions pures. */
import { estimateMaxCostUsd } from "@/lib/seo/ai/pricing";
import { AI_COMPLETE_MAX_ATTEMPTS } from "@/lib/seo/ai/types";
import { formatQuoteUsd } from "@/lib/seo/ai-visibility/quote";
import type { RewriteQuoteView } from "../types";
import { RewriteHttpError } from "./errors";
import type { RewriteAiRequest } from "./prompt";

const EPSILON = 1e-9;

/** Arrondi par excès au centime (le bruit des flottants est écarté avant). */
function ceilToCent(usd: number): number {
  return Math.ceil(Math.round(usd * 1e6) / 1e4) / 100;
}

export interface RewriteQuoteRequest {
  /** Nombre de passages à réécrire. */
  passages: number;
  initial: RewriteAiRequest;
  /** Retentative au pire cas (tous les passages). */
  retry: RewriteAiRequest;
}

function callCost(model: string, req: RewriteAiRequest): number {
  const inputChars = req.system.reduce((sum, b) => sum + b.text.length, 0) + req.user.length;
  return estimateMaxCostUsd(model, { inputChars, maxOutputTokens: req.maxOutputTokens });
}

/**
 * Coût maximal : (appel initial + retentative de tous les passages) × nombre maximal de tentatives du client IA
 * (`AI_COMPLETE_MAX_ATTEMPTS` : chacun des deux appels peut être refait une fois), arrondi par excès au centime (0,01 $ au minimum). */
export function buildRewriteQuote(input: { request: RewriteQuoteRequest; model: string }): RewriteQuoteView {
  const { request, model } = input;
  if (request.passages <= 0) return { passages: 0, estimatedCostUsd: 0 };
  const total = (callCost(model, request.initial) + callCost(model, request.retry)) * AI_COMPLETE_MAX_ATTEMPTS;
  return { passages: request.passages, estimatedCostUsd: Math.max(0.01, ceilToCent(total)) };
}

/** 402 `cap_reached` si le plafond mensuel d'IA est atteint ou ne couvre pas l'estimation. */
export function checkRewriteBudget(input: { estimatedUsd: number; remainingUsd: number }): void {
  const { estimatedUsd, remainingUsd } = input;
  if (!(remainingUsd > 0)) {
    throw new RewriteHttpError(
      402,
      "Le plafond mensuel d'IA est atteint : la réécriture n'est pas possible. Vous pouvez l'ajuster dans Paramètres › IA.",
      "cap_reached",
    );
  }
  if (estimatedUsd > remainingUsd + EPSILON) {
    throw new RewriteHttpError(
      402,
      `Cette réécriture est estimée à ${formatQuoteUsd(estimatedUsd)}, mais il ne reste que ${formatQuoteUsd(remainingUsd)} sur le plafond mensuel d'IA. Vous pouvez l'ajuster dans Paramètres › IA.`,
      "cap_reached",
    );
  }
}

/** 409 `cost_changed` si l'estimation dépasse le montant confirmé (un montant illisible compte comme un coût changé). */
export function checkRewriteCost(input: { estimatedUsd: number; maxCostUsd: number; quote?: RewriteQuoteView }): void {
  const { estimatedUsd, maxCostUsd } = input;
  if (!Number.isFinite(maxCostUsd) || maxCostUsd + EPSILON < estimatedUsd) {
    const before = Number.isFinite(maxCostUsd) ? formatQuoteUsd(maxCostUsd) : "un montant inconnu";
    throw new RewriteHttpError(
      409,
      `Le coût estimé a changé (${formatQuoteUsd(estimatedUsd)} au lieu de ${before}). Relisez le devis puis confirmez à nouveau.`,
      "cost_changed",
      { quote: input.quote ?? { passages: 0, estimatedCostUsd: estimatedUsd } },
    );
  }
}
