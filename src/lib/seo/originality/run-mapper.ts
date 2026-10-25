/** Conversion pure entre lignes stockées et relevés d'originalité exposés à l'écran. */
import { z } from "zod";
import type { StoredRun } from "./ports";
import { EXCERPT_MAX, MAX_SOURCES, type OriginalityLevel, type OriginalityReport, type OriginalityRun } from "./types";

const MAX_PASSAGES = 2000;
const MAX_REPEATS = 500;
const MAX_FAILURES = 50;
const MAX_PARAPHRASES = 200;

const levelSchema = z.enum(["good", "watch", "low"]);
const count = z.number().int().min(0);

const sourceSchema = z.object({
  id: z.string(),
  kind: z.enum(["COMPETITOR", "SITE_DOCUMENT"]),
  label: z.string(),
  url: z.string().nullable(),
  documentId: z.string().nullable(),
  position: z.number().nullable(),
  wordCount: count,
});

const reportSchema = z.object({
  score: z.number().int().min(0).max(100),
  level: levelSchema,
  wordCount: count,
  copiedWordCount: count,
  sources: z.array(sourceSchema),
  sourcesCompared: count,
  passages: z.array(
    z.object({ start: count, end: count, wordCount: count, sourceId: z.string(), excerpt: z.string() }),
  ),
  repeats: z.array(z.object({ start: count, end: count, wordCount: count, occurrences: count })),
  failures: z.array(z.object({ url: z.string(), reason: z.string() })),
  paraphrases: z
    .array(
      z.object({
        start: count,
        end: count,
        wordCount: count,
        sourceId: z.string(),
        excerpt: z.string(),
        confidence: z.number().int().min(0).max(100),
      }),
    )
    .optional(),
  paraphraseAnalysis: z
    .object({ checked: z.boolean(), pairsJudged: count, costUsd: z.number().min(0), message: z.string().nullable() })
    .optional(),
});

/** JSON stocké -> rapport. Tableaux et extraits bornés ; `null` si illisible. */
export function parseStoredReport(json: string): OriginalityReport | null {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  const parsed = reportSchema.safeParse(raw);
  if (!parsed.success) return null;
  const { paraphrases, paraphraseAnalysis, ...r } = parsed.data;
  return {
    ...r,
    sources: r.sources.slice(0, MAX_SOURCES),
    passages: r.passages.slice(0, MAX_PASSAGES).map((p) => ({ ...p, excerpt: p.excerpt.slice(0, EXCERPT_MAX) })),
    repeats: r.repeats.slice(0, MAX_REPEATS),
    failures: r.failures.slice(0, MAX_FAILURES),
    // Un ancien relevé n'a pas ces champs : aucune clé `undefined` n'est ajoutée.
    ...(paraphrases ? { paraphrases: paraphrases.slice(0, MAX_PARAPHRASES).map((p) => ({ ...p, excerpt: p.excerpt.slice(0, EXCERPT_MAX) })) } : {}),
    ...(paraphraseAnalysis ? { paraphraseAnalysis } : {}),
  };
}

export function serializeReport(report: OriginalityReport): string {
  return JSON.stringify(report);
}

/** `stale` : le texte a changé depuis le relevé (faux si l'empreinte actuelle est inconnue). */
export function toOriginalityRun(row: StoredRun, currentContentHash: string | null): OriginalityRun | null {
  const report = parseStoredReport(row.report);
  if (!report) return null;
  return {
    id: row.id,
    documentId: row.documentId,
    createdAt: row.createdAt.toISOString(),
    contentHash: row.contentHash,
    costUsd: row.costUsd,
    fromCache: row.fromCache,
    stale: currentContentHash !== null && row.contentHash !== currentContentHash,
    report,
  };
}

export interface OriginalityRunSummary {
  id: string;
  createdAt: string;
  score: number;
  level: OriginalityLevel;
  costUsd: number;
  fromCache: boolean;
  stale: boolean;
}

export function toRunSummary(row: StoredRun, currentContentHash: string | null): OriginalityRunSummary | null {
  const level = levelSchema.safeParse(row.level);
  if (!level.success) return null;
  return {
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    score: row.score,
    level: level.data,
    costUsd: row.costUsd,
    fromCache: row.fromCache,
    stale: currentContentHash !== null && row.contentHash !== currentContentHash,
  };
}
