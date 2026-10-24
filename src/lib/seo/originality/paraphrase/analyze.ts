/**
 * Analyse des reformulations : présélection sans IA, jugement par IA, conversion en passages et fusion dans le rapport.
 * L'analyse exacte (note, niveau, passages repris) n'est JAMAIS modifiée : les reformulations s'ajoutent à côté.
 */
import { AiError } from "@/lib/seo/ai/errors";
import type { AiPort } from "@/lib/seo/writing/ai-port";
import {
  EXCERPT_MAX,
  PARAPHRASE_MIN_CONFIDENCE,
  type OriginalityReport,
  type OriginalitySource,
  type ParaphraseAnalysis,
  type ParaphrasedPassage,
} from "../types";
import { judgePairs } from "./judge";
import { preselectPairs } from "./preselect";
import type { AnalyzeParaphrasesInput, CandidatePair, ParaphraseOutcome } from "./types";

const GENERIC_FAILURE = "L'analyse des reformulations a échoué : l'analyse exacte est conservée.";

/** Coupe proprement un extrait à EXCERPT_MAX caractères (sur une limite de mot si possible), avec « … » s'il est coupé. */
export function truncateExcerpt(text: string, max = EXCERPT_MAX): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(" ");
  const base = lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut;
  return `${base.replace(/[\s,;:.!?-]+$/, "")}…`;
}

function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

/** Indisponibilité de l'analyse (aucun appel possible, service coupé…). */
export function paraphraseUnavailable(message: string): ParaphraseAnalysis {
  return { checked: false, pairsJudged: 0, costUsd: 0, message };
}

function errorMessage(error: unknown): string {
  return error instanceof AiError && error.message.trim() ? error.message.trim() : GENERIC_FAILURE;
}

function partialReason(error: unknown): string {
  const raw = error instanceof AiError && error.message.trim() ? error.message.trim() : "erreur inattendue";
  return raw.replace(/[\s.!]+$/, "");
}

const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }) => a.start < b.end && a.end > b.start;

/** Ne garde que les paires jugées « paraphrase » à confiance suffisante, sans chevauchement (la plus sûre d'abord). */
function selectPassages(
  pairs: CandidatePair[],
  verdicts: Map<number, { verdict: string; confidence: number }>,
  copied: readonly { start: number; end: number }[],
): ParaphrasedPassage[] {
  const candidates: ParaphrasedPassage[] = [];
  for (const pair of pairs) {
    const j = verdicts.get(pair.id);
    if (!j || j.verdict !== "paraphrase" || j.confidence < PARAPHRASE_MIN_CONFIDENCE) continue;
    if (pair.end <= pair.start || copied.some((c) => overlaps(c, pair))) continue;
    candidates.push({
      start: pair.start,
      end: pair.end,
      wordCount: pair.wordCount,
      sourceId: pair.sourceId,
      excerpt: truncateExcerpt(pair.sourceText),
      confidence: j.confidence,
    });
  }
  const kept: ParaphrasedPassage[] = [];
  for (const c of [...candidates].sort((a, b) => b.confidence - a.confidence || a.start - b.start)) {
    if (!kept.some((k) => overlaps(k, c))) kept.push(c);
  }
  return kept.sort((a, b) => a.start - b.start);
}

function extraSourcesFor(paraphrases: ParaphrasedPassage[], input: AnalyzeParaphrasesInput): OriginalitySource[] {
  const known = new Set(input.report.sources.map((s) => s.id));
  const extra: OriginalitySource[] = [];
  for (const p of paraphrases) {
    if (known.has(p.sourceId)) continue;
    const src = input.sources.find((s) => s.id === p.sourceId);
    if (!src) continue;
    known.add(src.id);
    extra.push({
      id: src.id,
      kind: src.kind,
      label: src.label,
      url: src.url,
      documentId: src.documentId,
      position: src.position,
      wordCount: countWords(src.text),
    });
  }
  return extra;
}

export async function analyzeParaphrases(
  input: AnalyzeParaphrasesInput,
  deps: { ai?: AiPort; preselect?: typeof preselectPairs } = {},
): Promise<ParaphraseOutcome> {
  const empty = (analysis: ParaphraseAnalysis): ParaphraseOutcome => ({ paraphrases: [], extraSources: [], analysis });
  try {
    const preselect = deps.preselect ?? preselectPairs;
    const pairs = preselect({ text: input.text, sources: input.sources, copied: input.report.passages });
    if (pairs.length === 0) return empty({ checked: true, pairsJudged: 0, costUsd: 0, message: null });

    const judged = await judgePairs(pairs, {
      ai: deps.ai,
      siteId: input.siteId,
      documentId: input.documentId,
      signal: input.signal,
    });
    const verdicts = new Map(judged.judgments.map((j) => [j.id, j]));
    const paraphrases = selectPassages(pairs, verdicts, input.report.passages);
    const pairsJudged = judged.judgments.length;

    let message: string | null = null;
    if (judged.error) {
      message = pairsJudged > 0 ? `Seule une partie des phrases a pu être examinée (${partialReason(judged.error)}).` : errorMessage(judged.error);
    } else if (pairsJudged === 0) {
      message = "Le modèle n'a renvoyé aucun jugement exploitable : l'analyse exacte est conservée.";
    }
    return {
      paraphrases,
      extraSources: extraSourcesFor(paraphrases, input),
      analysis: { checked: pairsJudged > 0, pairsJudged, costUsd: judged.costUsd, message },
    };
  } catch (err) {
    return empty(paraphraseUnavailable(errorMessage(err)));
  }
}

/** Copie du rapport enrichie des reformulations ; note, niveau et analyse exacte ne bougent pas. */
export function mergeParaphrases(report: OriginalityReport, outcome: ParaphraseOutcome): OriginalityReport {
  return {
    ...report,
    sources: [...report.sources, ...outcome.extraSources],
    paraphrases: [...outcome.paraphrases],
    paraphraseAnalysis: { ...outcome.analysis },
  };
}
