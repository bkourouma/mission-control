/**
 * Schémas zod des formes JSON de l'originalité des pages publiées (phase 3, lot 0). Les types métier restent ceux de
 * `types.ts` (contrat partagé) ; ces schémas servent à relire les colonnes JSON (`duplicates`) et à valider les réponses HTTP.
 *
 * Routes (lot 4, sous `/api/seo/{siteId}/originalite-pages`) :
 * - GET `` → `PageOriginalityOverview` (dernier scan et éléments paginés / triés) ; POST `` lance un scan
 * - GET `/{scanId}` → statut et éléments ; POST `/{scanId}/annuler`
 */
import { z } from "zod";
import type { PageDuplicate, PageOriginalityItem, PageOriginalityOverview, PageOriginalityScan } from "./types";

const nonNegInt = z.number().int().min(0);

export const pageScanStatusSchema = z.enum(["RUNNING", "DONE", "FAILED", "CANCELED"]);

export const pageDuplicateSchema = z.object({
  kind: z.enum(["PAGE", "DOCUMENT"]),
  url: z.string().nullable(),
  documentId: z.string().nullable(),
  label: z.string(),
  sharedWordCount: nonNegInt,
  ratio: z.number().min(0).max(1),
});

/** Colonne JSON `SeoPageOriginality.duplicates`. */
export const pageDuplicatesSchema = z.array(pageDuplicateSchema);

export const pageOriginalityItemSchema = z.object({
  id: z.string(),
  url: z.string(),
  title: z.string().nullable(),
  wordCount: nonNegInt,
  score: z.number().int().min(0).max(100).nullable(),
  level: z.enum(["good", "watch", "low"]).nullable(),
  duplicates: pageDuplicatesSchema,
  readError: z.string().nullable(),
});

export const pageOriginalityScanSchema = z.object({
  id: z.string(),
  status: pageScanStatusSchema,
  origin: z.enum(["audit", "sitemap"]),
  pagesPlanned: nonNegInt,
  pagesRead: nonNegInt,
  pagesScored: nonNegInt,
  error: z.string().nullable(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
});

export const pageOriginalityOverviewSchema = z.object({
  scan: pageOriginalityScanSchema.nullable(),
  items: z.array(pageOriginalityItemSchema),
  total: nonNegInt,
});

export type { PageDuplicate, PageOriginalityItem, PageOriginalityOverview, PageOriginalityScan };
