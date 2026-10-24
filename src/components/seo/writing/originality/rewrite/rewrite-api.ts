import type { RewriteQuoteView, RewriteResult } from "@/lib/seo/originality/types";

/** Les deux appels réseau de la réécriture (mêmes signatures que `WritingApi`). */
export interface RewriteApi {
  quoteRewrite(documentId: string, input: { runId: string; passageIndexes: number[] }): Promise<RewriteQuoteView>;
  runRewrite(documentId: string, input: { runId: string; passageIndexes: number[]; maxCostUsd: number }): Promise<RewriteResult>;
}

/** Remplacement demandé à l'éditeur : `expectedText` est le texte du SEUL passage attendu sur [start, end[ (pas le texte entier). */
export type RewriteApplyChange = { start: number; end: number; expectedText: string; replacement: string };

/** Applique le remplacement ; renvoie false si le texte a changé autour du passage (rien n'est modifié). */
export type RewriteApplyHandler = (change: RewriteApplyChange) => boolean;
