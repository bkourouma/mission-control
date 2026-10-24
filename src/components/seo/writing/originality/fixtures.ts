/** Données d'exemple partagées par les tests du panneau d'originalité (aucune dépendance au navigateur). */
import type { OriginalityHistoryItem } from "./overview";
import type { OriginalityQuote, OriginalityReport, OriginalityRun, OriginalitySource, ParaphraseAnalysis, ParaphrasedPassage } from "@/lib/seo/originality/types";

export const SOURCES: OriginalitySource[] = [
  { id: "s1", kind: "COMPETITOR", label: "Isolation des combles : le guide", url: "https://exemple.fr/guide-combles", documentId: null, position: 2, wordCount: 1800 },
  { id: "s2", kind: "SITE_DOCUMENT", label: "Prix de l'isolation 2026", url: null, documentId: "doc-42", position: null, wordCount: 950 },
];

export function makeReport(overrides: Partial<OriginalityReport> = {}): OriginalityReport {
  return {
    score: 72,
    level: "watch",
    wordCount: 500,
    copiedWordCount: 140,
    sources: SOURCES,
    sourcesCompared: 11,
    passages: [
      { start: 120, end: 260, wordCount: 24, sourceId: "s2", excerpt: "La laine de verre reste le choix le plus courant pour isoler les combles perdus." },
      { start: 10, end: 90, wordCount: 14, sourceId: "s1", excerpt: "Isoler ses combles permet de réduire jusqu'à 30 % des déperditions de chaleur." },
    ],
    repeats: [{ start: 300, end: 380, wordCount: 14, occurrences: 2 }],
    failures: [{ url: "https://lent.example.org/page", reason: "La page n'a pas répondu à temps." }],
    ...overrides,
  };
}

export function makeRun(overrides: Partial<OriginalityRun> = {}, report: Partial<OriginalityReport> = {}): OriginalityRun {
  return {
    id: "run-1",
    documentId: "doc-1",
    createdAt: "2026-10-24T14:05:00.000Z",
    contentHash: "abc123",
    costUsd: 0.002,
    fromCache: false,
    stale: false,
    report: makeReport(report),
    ...overrides,
  };
}

export function makeHistoryItem(overrides: Partial<OriginalityHistoryItem> = {}): OriginalityHistoryItem {
  return { id: "run-1", createdAt: "2026-10-24T14:05:00.000Z", score: 72, level: "watch", stale: false, ...overrides };
}

export const QUOTE: OriginalityQuote = { pagesToRead: 10, serpCached: false, estimatedCostUsd: 0.002, siteDocuments: 14 };

export function makeParaphrase(overrides: Partial<ParaphrasedPassage> = {}): ParaphrasedPassage {
  return {
    start: 40,
    end: 110,
    wordCount: 12,
    sourceId: "s1",
    excerpt: "Isoler ses combles permet de réduire jusqu'à 30 % des déperditions de chaleur.",
    confidence: 82,
    ...overrides,
  };
}

export function makeParaphraseAnalysis(overrides: Partial<ParaphraseAnalysis> = {}): ParaphraseAnalysis {
  return { checked: true, pairsJudged: 18, costUsd: 0.004, message: null, ...overrides };
}
