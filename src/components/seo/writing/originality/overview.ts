/**
 * Accès aux données de l'originalité tel que le panneau l'utilise. Les trois méthodes sont celles de `WritingApi` ;
 * cette interface réduite évite de dépendre du reste de l'API et facilite les doubles de test.
 */
import type { OriginalityHistoryItem, OriginalityOverview } from "@/lib/seo/originality/schemas";
import type { OriginalityQuote, OriginalityRun } from "@/lib/seo/originality/types";

export type { OriginalityHistoryItem, OriginalityOverview };

/**
 * Devis tel que l'interface le lit : le contrat de base, plus des champs facultatifs que le service peut ajouter
 * (`mode` « site_only » = comparaison aux seuls textes du site, `message` = précision à afficher, `block` = raison
 * qui interdit de lancer l'analyse). Sans ces champs, le devis est celui du contrat.
 */
export interface OriginalityQuoteView extends OriginalityQuote {
  mode?: "full" | "site_only";
  message?: string;
  block?: string | { message?: string } | boolean;
}

export interface OriginalityApi {
  getOriginality(documentId: string): Promise<OriginalityOverview>;
  quoteOriginality(documentId: string): Promise<OriginalityQuote>;
  runOriginality(documentId: string, request: { maxCostUsd: number }, signal?: AbortSignal): Promise<OriginalityRun>;
}
