/**
 * Données du « Rapport d'originalité » en PDF : lecture tolérante du relevé stocké.
 * Le noyau du relevé passe par `parseStoredReport` ; les reformulations (`paraphrases`, `paraphraseAnalysis`) sont lues à part
 * avec un schéma tolérant : champs absents ou invalides = ignorés, jamais d'échec.
 */
import { z } from "zod";
import { parseStoredReport } from "../run-mapper";
import { EXCERPT_MAX, type OriginalityReport, type ParaphrasedPassage } from "../types";

const MAX_PARAPHRASES = 200;
const count = z.number().int().min(0);

const paraphraseSchema = z.object({
  start: count,
  end: count,
  wordCount: count,
  sourceId: z.string(),
  excerpt: z.string(),
  confidence: z.number().int().min(0).max(100),
});

const analysisSchema = z.object({
  checked: z.boolean(),
  pairsJudged: z.number().finite().catch(0),
  costUsd: z.number().finite().catch(0),
  message: z.string().nullable().catch(null),
});

/** Relevé complet (noyau + reformulations éventuelles), ou null si le noyau est illisible. */
export function parseReportWithExtras(json: string): OriginalityReport | null {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  // Les deux champs de reformulation sont retirés avant le schéma strict du noyau, puis relus à part (tolérants).
  const { paraphrases, paraphraseAnalysis, ...coreRaw } = raw as Record<string, unknown>;
  const core = parseStoredReport(JSON.stringify(coreRaw));
  if (!core) return null;
  const extra = { paraphrases, paraphraseAnalysis };

  const report: OriginalityReport = { ...core };
  if (Array.isArray(extra.paraphrases)) {
    const items: ParaphrasedPassage[] = [];
    for (const item of extra.paraphrases.slice(0, MAX_PARAPHRASES)) {
      const parsed = paraphraseSchema.safeParse(item);
      if (parsed.success) items.push({ ...parsed.data, excerpt: parsed.data.excerpt.slice(0, EXCERPT_MAX) });
    }
    report.paraphrases = items;
  }
  const analysis = analysisSchema.safeParse(extra.paraphraseAnalysis);
  if (analysis.success) report.paraphraseAnalysis = analysis.data;
  return report;
}
