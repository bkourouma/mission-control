/** Devis d'un relevé d'originalité et obstacles éventuels. Fonctions pures. */
import { roundUsd } from "@/lib/dataforseo/config";
import { SERP_LIVE_COST_PER_PAGE_USD } from "@/lib/seo/keywords-research/cost";
import { formatQuoteUsd } from "@/lib/seo/ai-visibility/quote";
import type { OriginalityQuote } from "./types";

/** Nombre maximal de pages concurrentes lues. */
export const SERP_PAGES_MAX = 10;

const EPSILON = 1e-9;

export type OriginalityMode = "full" | "site_only";

export interface OriginalityQuoteInfo extends OriginalityQuote {
  /** Part IA (recherche des reformulations), INCLUSE dans `estimatedCostUsd` ; absente sans l'option ou si l'IA est indisponible. */
  aiCostUsd?: number;
  mode: OriginalityMode;
  /** Explique le mode « sans concurrents » ; null en mode complet. */
  message: string | null;
}

export type OriginalityBlock = {
  code: "not_configured" | "cap_reached" | "cost_changed" | "no_location";
  message: string;
  status: number;
};

export function buildOriginalityQuote(input: {
  /** Lignes concurrentes (hors site) du cache frais ; null = pas de cache frais. */
  serpCachedRows: number | null;
  serpConfigured: boolean;
  siteDocuments: number;
}): OriginalityQuoteInfo {
  const siteDocuments = Math.max(0, Math.floor(input.siteDocuments));
  if (input.serpCachedRows !== null) {
    return { pagesToRead: input.serpCachedRows, serpCached: true, estimatedCostUsd: 0, siteDocuments, mode: "full", message: null };
  }
  if (input.serpConfigured) {
    return {
      pagesToRead: SERP_PAGES_MAX,
      serpCached: false,
      estimatedCostUsd: SERP_LIVE_COST_PER_PAGE_USD,
      siteDocuments,
      mode: "full",
      message: null,
    };
  }
  return {
    pagesToRead: 0,
    serpCached: false,
    estimatedCostUsd: 0,
    siteDocuments,
    mode: "site_only",
    message:
      "DataForSEO n'est pas configuré et aucun relevé de Google n'est en cache : la comparaison se fait uniquement avec les autres textes de ce site, sans les concurrents.",
  };
}

/** Résultat de la décision « reformulations disponibles » : coût IA maximal estimé, ou message d'indisponibilité. */
export type ParaphraseAvailability = { available: true; aiCostUsd: number } | { available: false; message: string };

/**
 * Fusionne la part IA dans un devis (pur). Disponible : `estimatedCostUsd` = part SERP + `aiCostUsd`. Indisponible : le
 * message s'ajoute à `message` (séparé par un espace) sans rien bloquer ; ni coût ni `aiCostUsd` ajoutés.
 */
export function withParaphraseCost(quote: OriginalityQuoteInfo, availability: ParaphraseAvailability): OriginalityQuoteInfo {
  if (availability.available) {
    return { ...quote, estimatedCostUsd: roundUsd(quote.estimatedCostUsd + availability.aiCostUsd), aiCostUsd: availability.aiCostUsd };
  }
  return { ...quote, message: quote.message ? `${quote.message} ${availability.message}` : availability.message };
}

/** Part du devis facturée par DataForSEO (le total moins la part IA). */
export function serpCostUsd(quote: OriginalityQuoteInfo): number {
  return roundUsd(Math.max(0, quote.estimatedCostUsd - (quote.aiCostUsd ?? 0)));
}

export function checkOriginalityQuote(input: {
  quote: OriginalityQuoteInfo;
  /** Reste du plafond mensuel DataForSEO ; null = inconnu. */
  remainingUsd: number | null;
  maxCostUsd?: number;
}): OriginalityBlock | null {
  const { quote, remainingUsd, maxCostUsd } = input;
  if (quote.mode === "site_only" && quote.siteDocuments === 0) {
    return {
      code: "not_configured",
      status: 503,
      message: "DataForSEO n'est pas configuré et ce site n'a pas d'autre texte à comparer : ajoutez les identifiants DataForSEO ou rédigez d'autres textes.",
    };
  }
  // Le plafond DataForSEO ne concerne que la part SERP ; la part IA a son propre plafond (vérifié à la décision des reformulations).
  const serpUsd = serpCostUsd(quote);
  if (serpUsd > 0 && remainingUsd !== null && serpUsd > remainingUsd + EPSILON) {
    return {
      code: "cap_reached",
      status: 402,
      message: `Ce relevé est estimé à ${formatQuoteUsd(serpUsd)}, mais il ne reste que ${formatQuoteUsd(Math.max(0, remainingUsd))} sur le plafond mensuel DataForSEO. Vous pouvez l'ajuster dans Paramètres.`,
    };
  }
  // Un montant confirmé illisible (NaN) est traité comme un coût changé.
  if (maxCostUsd !== undefined && (!Number.isFinite(maxCostUsd) || maxCostUsd + EPSILON < quote.estimatedCostUsd)) {
    const before = Number.isFinite(maxCostUsd) ? formatQuoteUsd(maxCostUsd) : "un montant inconnu";
    return {
      code: "cost_changed",
      status: 409,
      message: `Le coût estimé a changé (${formatQuoteUsd(quote.estimatedCostUsd)} au lieu de ${before}). Relisez le devis puis confirmez à nouveau.`,
    };
  }
  return null;
}
