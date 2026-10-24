/**
 * Schémas zod et formes de réponse des routes d'originalité (lot 0). Ils décrivent le contrat HTTP entre le service (lot 2)
 * et l'interface (lot 3) ; les types métier restent ceux de `types.ts` (contrat partagé).
 *
 * Routes (sous `/api/seo/{siteId}/redaction/documents/{docId}/originalite`) :
 * - GET `` → `OriginalityOverview` (dernier relevé, `null` s'il n'y en a pas, et historique)
 * - GET `/devis` → `{ quote: OriginalityQuoteView }` (OriginalityQuote + `mode`, `message`, `block` facultatifs), sans effet de bord
 * - POST `` corps `{ maxCostUsd }` → 200 `{ run: OriginalityRun }` ; 409 `cost_changed` avec `{ error, code, quote }`
 */
import { z } from "zod";
import type { OriginalityLevel, OriginalityQuote, OriginalityReport, OriginalityRun } from "./types";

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

/** Corps du lancement : le plafond de coût accepté par l'utilisateur (le devis affiché). */
export const runOriginalityRequestSchema = z.object({
  maxCostUsd: z.number({ error: "Le plafond de coût doit être un nombre." }).min(0, "Le plafond de coût ne peut pas être négatif.").max(10, "Le plafond de coût est trop élevé."),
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
}

export type { OriginalityQuote, OriginalityReport, OriginalityRun };
