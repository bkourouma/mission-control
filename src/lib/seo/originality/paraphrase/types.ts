/**
 * Contrat interne de la détection de reformulations (paraphrase par IA, phase 3 SEO).
 *
 * Étape 1 (sans IA, `preselect.ts`) : paires phrase du texte <-> phrase d'une source, au plus PARAPHRASE_MAX_PAIRS.
 * Étape 2 (`judge.ts`) : jugement par IA en un ou deux appels JSON groupés.
 * Étape 3 (`analyze.ts`) : conversion en `ParaphrasedPassage` et fusion dans l'`OriginalityReport` (ni note ni niveau modifiés).
 */
import type { EngineSource } from "../ports";
import type { OriginalityReport, OriginalitySource, ParaphraseAnalysis, ParaphrasedPassage } from "../types";

/** Paires jugées par appel IA : 30 paires -> 2 appels au plus. */
export const PARAPHRASE_BATCH_SIZE = 15;
/** Phrases retenues : de MIN à MAX mots, au plus MAX_SENTENCE_CHARS caractères (bornes de la taille du prompt, donc du devis). */
export const MIN_SENTENCE_WORDS = 7;
export const MAX_SENTENCE_WORDS = 60;
export const MAX_SENTENCE_CHARS = 500;

export interface CandidatePair {
  /** 1..n, dans l'ordre du texte. */
  id: number;
  /** Phrase du texte : décalages UTF-16 dans `text` (sans espace de bord), `text.slice(start, end)`. */
  start: number;
  end: number;
  text: string;
  wordCount: number;
  sourceId: string;
  /** Phrase de la source (≤ MAX_SENTENCE_CHARS). */
  sourceText: string;
  /** Similarité lexicale 0-1 (mots normalisés, hors mots vides). */
  similarity: number;
}

export interface PreselectInput {
  /** `htmlToText(document.content)`. */
  text: string;
  sources: Pick<EngineSource, "id" | "text">[];
  /** Passages déjà repris à l'identique (`report.passages`) : toute phrase du texte qui en recouvre un est écartée. */
  copied: readonly { start: number; end: number }[];
  /** Défaut : PARAPHRASE_MAX_PAIRS. */
  maxPairs?: number;
}

export interface ParaphraseJudgment {
  id: number;
  verdict: "paraphrase" | "distinct";
  /** 0-100 entier. */
  confidence: number;
}

export interface JudgeResult {
  /** Jugements valides reçus (ids connus, sans doublon), même si un appel a échoué. */
  judgments: ParaphraseJudgment[];
  costUsd: number;
  calls: number;
  /** Première erreur rencontrée (les jugements des appels réussis sont gardés) ; null si tout est passé. */
  error: unknown | null;
}

export interface AnalyzeParaphrasesInput {
  text: string;
  /** Rapport exact déjà calculé (lu seulement). */
  report: OriginalityReport;
  /** Sources complètes envoyées au moteur (avec texte). */
  sources: EngineSource[];
  siteId: string;
  documentId: string;
  signal?: AbortSignal;
}

export interface ParaphraseOutcome {
  paraphrases: ParaphrasedPassage[];
  analysis: ParaphraseAnalysis;
  /** Sources citées par `paraphrases` mais absentes de `report.sources` (à y ajouter pour afficher leur titre). */
  extraSources: OriginalitySource[];
}
