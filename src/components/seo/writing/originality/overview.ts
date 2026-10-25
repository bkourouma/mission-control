/**
 * Accès aux données de l'originalité tel que le panneau l'utilise. Les trois méthodes sont celles de `WritingApi` ;
 * cette interface réduite évite de dépendre du reste de l'API et facilite les doubles de test.
 */
import type { OriginalityHistoryItem, OriginalityOverview, OriginalityQuoteView } from "@/lib/seo/originality/schemas";
import type { OriginalityRun } from "@/lib/seo/originality/types";

export type { OriginalityHistoryItem, OriginalityOverview };

export type { OriginalityQuoteView } from "@/lib/seo/originality/schemas";

export interface OriginalityApi {
  getOriginality(documentId: string): Promise<OriginalityOverview>;
  quoteOriginality(documentId: string, opts?: { withParaphrase?: boolean }): Promise<OriginalityQuoteView>;
  runOriginality(documentId: string, request: { maxCostUsd: number; withParaphrase?: boolean }, signal?: AbortSignal): Promise<OriginalityRun>;
}
