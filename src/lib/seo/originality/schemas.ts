/**
 * Schémas zod et formes de réponse des routes d'originalité (lot 0). Ils décrivent le contrat HTTP entre le service (lot 2)
 * et l'interface (lot 3) ; les types métier restent ceux de `types.ts` (contrat partagé).
 *
 * Routes (sous `/api/seo/{siteId}/redaction/documents/{docId}/originalite`) :
 * - GET `` → `OriginalityOverview` (dernier relevé, `null` s'il n'y en a pas, et historique)
 * - GET `/devis` → `{ quote: OriginalityQuoteView }` (OriginalityQuote + `mode`, `message`, `block` facultatifs), sans effet de bord
 * - POST `` corps `{ maxCostUsd, withParaphrase? }` → 200 `{ run: OriginalityRun }` ; 409 `cost_changed` avec `{ error, code, quote }`
 *
 * Phase 3 : `GET /devis?paraphrase=1` (devis incluant l'IA), `POST /reecriture/devis` (corps `{ runId, passageIndexes }` → `RewriteQuoteView`) et
 * `POST /reecriture` (corps `{ runId, passageIndexes, maxCostUsd }` → `RewriteResult`), toutes sous la même base.
 */
import { z } from "zod";
import type { OriginalityLevel, OriginalityQuote, OriginalityReport, OriginalityRun, RewriteProposal, RewriteQuoteView, RewriteResult } from "./types";

const level = z.enum(["good", "watch", "low"]);
const nonNegInt = z.number().int().min(0);

export const originalitySourceSchema = z.object({
  id: z.string(),
  kind: z.enum(["COMPETITOR", "SITE_DOCUMENT"]),
  label: z.string(),
  url: z.string().nullable(),
  documentId: z.string().nullable(),
  position: z.number().int().nullable(),
  wordCount: nonNegInt,
});

export const copiedPassageSchema = z.object({
  start: nonNegInt,
  end: nonNegInt,
  wordCount: nonNegInt,
  sourceId: z.string(),
  excerpt: z.string(),
});

export const repeatedPassageSchema = z.object({
  start: nonNegInt,
  end: nonNegInt,
  wordCount: nonNegInt,
  occurrences: nonNegInt,
});

/** Reformulation probable (phase 3) : mêmes offsets que `copiedPassageSchema`, plus la confiance du juge (0-100). */
export const paraphrasedPassageSchema = z.object({
  start: nonNegInt,
  end: nonNegInt,
  wordCount: nonNegInt,
  sourceId: z.string(),
  excerpt: z.string(),
  confidence: z.number().int().min(0).max(100),
});

/** État de la recherche de reformulations (phase 3). */
export const paraphraseAnalysisSchema = z.object({
  checked: z.boolean(),
  pairsJudged: nonNegInt,
  costUsd: z.number().min(0),
  message: z.string().nullable(),
});

export const originalityReportSchema = z.object({
  score: z.number().int().min(0).max(100),
  level,
  wordCount: nonNegInt,
  copiedWordCount: nonNegInt,
  sources: z.array(originalitySourceSchema),
  sourcesCompared: nonNegInt,
  passages: z.array(copiedPassageSchema),
  repeats: z.array(repeatedPassageSchema),
  failures: z.array(z.object({ url: z.string(), reason: z.string() })),
  /** Phase 3, facultatifs : les relevés enregistrés avant la phase 3 restent valides. */
  paraphrases: z.array(paraphrasedPassageSchema).optional(),
  paraphraseAnalysis: paraphraseAnalysisSchema.optional(),
});

export const originalityRunSchema = z.object({
  id: z.string(),
  documentId: z.string(),
  createdAt: z.string(),
  contentHash: z.string(),
  costUsd: z.number().min(0),
  fromCache: z.boolean(),
  stale: z.boolean(),
  report: originalityReportSchema,
});

/** Obstacle au lancement de l'analyse (503 rien à comparer, 402 plafond, 409 coût changé) : le texte est en français. */
export const originalityBlockSchema = z.object({
  code: z.enum(["not_configured", "cap_reached", "cost_changed", "no_location"]),
  message: z.string(),
  status: z.number().int(),
});

export const originalityQuoteSchema = z.object({
  pagesToRead: nonNegInt,
  serpCached: z.boolean(),
  estimatedCostUsd: z.number().min(0),
  siteDocuments: nonNegInt,
  /** Facultatifs (ajoutés par le lot 2, rétrocompatibles) : `site_only` = « mode sans concurrents ». */
  mode: z.enum(["full", "site_only"]).optional(),
  /** Explication française du mode sans concurrents (null en mode complet). */
  message: z.string().nullable().optional(),
  /** Pourquoi l'analyse ne peut pas partir (null / absent : elle peut partir). */
  block: originalityBlockSchema.nullable().optional(),
  /** Phase 3 : part IA (jugement des reformulations) incluse dans `estimatedCostUsd` ; absent sans l'option. */
  aiCostUsd: z.number().min(0).optional(),
});

/** Une ligne de l'historique : assez pour afficher « 78 · 24 oct. », sans le détail du relevé. */
export const originalityHistoryItemSchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  score: z.number().int().min(0).max(100),
  level,
  stale: z.boolean(),
});

export const originalityOverviewSchema = z.object({
  latest: originalityRunSchema.nullable(),
  /** 10 relevés au plus, du plus récent au plus ancien (le dernier relevé en fait partie). */
  history: z.array(originalityHistoryItemSchema),
});

const maxCostUsdSchema = z
  .number({ error: "Le plafond de coût doit être un nombre." })
  .min(0, "Le plafond de coût ne peut pas être négatif.")
  .max(10, "Le plafond de coût est trop élevé.");

/** Corps du lancement : le plafond de coût accepté par l'utilisateur (le devis affiché) et, depuis la phase 3, l'option « reformulations » (par IA). */
export const runOriginalityRequestSchema = z.object({
  maxCostUsd: maxCostUsdSchema,
  withParaphrase: z.boolean({ error: "L'option des reformulations doit être vraie ou fausse." }).optional(),
});

/** Devis tel que l'écran le reçoit : le contrat `OriginalityQuote` plus le mode, son explication et l'obstacle éventuel. */
export type OriginalityQuoteView = z.infer<typeof originalityQuoteSchema>;

export interface OriginalityHistoryItem {
  id: string;
  createdAt: string;
  score: number;
  level: OriginalityLevel;
  stale: boolean;
}

export interface OriginalityOverview {
  latest: OriginalityRun | null;
  history: OriginalityHistoryItem[];
}

export interface RunOriginalityRequest {
  maxCostUsd: number;
  /** Phase 3 : chercher aussi les reformulations (jugement par IA, payant). Absent = faux. */
  withParaphrase?: boolean;
}

// --- Réécriture anti-reprise (phase 3, lot 1 les remplit) -----------------------------------------------------------

/**
 * Passages à réécrire : le relevé (`runId`) et les index dans `report.passages`. Le schéma ne contrôle que la FORME : les index
 * invalides, les doublons et le plafond `REWRITE_MAX_PASSAGES` sont refusés par le service (400), APRÈS le 409 `run_stale`.
 */
export const rewriteQuoteRequestSchema = z.object({
  runId: z.string({ error: "Le relevé d'originalité est obligatoire." }).min(1, "Le relevé d'originalité est obligatoire."),
  passageIndexes: z.array(z.number({ error: "Les passages doivent être désignés par leur numéro." }).int("Les passages doivent être désignés par leur numéro.").min(0, "Numéro de passage invalide."), {
    error: "La liste des passages est obligatoire.",
  }),
});

export const rewriteRequestSchema = rewriteQuoteRequestSchema.extend({ maxCostUsd: maxCostUsdSchema });

export const rewriteProposalSchema = z.object({
  passageIndex: nonNegInt,
  start: nonNegInt,
  end: nonNegInt,
  original: z.string(),
  rewritten: z.string(),
  stillCopied: z.boolean(),
  note: z.string().nullable(),
});

export const rewriteQuoteViewSchema = z.object({ passages: nonNegInt, estimatedCostUsd: z.number().min(0) });

export const rewriteResultSchema = z.object({ proposals: z.array(rewriteProposalSchema), costUsd: z.number().min(0) });

export interface RewriteQuoteRequest {
  runId: string;
  passageIndexes: number[];
}

export interface RewriteRequest extends RewriteQuoteRequest {
  maxCostUsd: number;
}

export type { OriginalityQuote, OriginalityReport, OriginalityRun, RewriteProposal, RewriteQuoteView, RewriteResult };
