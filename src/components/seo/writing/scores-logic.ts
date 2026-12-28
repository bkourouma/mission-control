/**
 * Logique pure du panneau de notes en direct : seuils de la jauge, tri des sujets, libellés de statut,
 * écart de ton, position sur l'échelle de lisibilité, légende des sujets surlignés.
 */
import {
  READABILITY_LEVELS,
  TONE_LEVELS,
  countWords,
  type ContentBrief,
  type ContentScores,
  type HighlightedSentence,
  type ReadabilityLevelId,
  type SeoCheckStatus,
  type ToneLevel,
  type TopicScore,
} from "@/lib/seo/writing/types";

/* -------------------------------------------------------------------------- */
/* Jauge du contenu                                                            */
/* -------------------------------------------------------------------------- */

export type GaugeTone = "ok" | "warn" | "bad";

export interface GaugeLevel {
  tone: GaugeTone;
  label: "Bon" | "À améliorer" | "Insuffisant";
}

/** Seuils de la jauge : 70 et plus « Bon », de 40 à moins de 70 « À améliorer », en dessous « Insuffisant ». */
export const GAUGE_THRESHOLDS = { good: 70, fair: 40 } as const;

/** Ramène une note dans 0-100 (arrondie) ; une valeur non numérique donne 0. */
export function clampScore(score: number): number {
  if (!Number.isFinite(score)) return 0;
  return Math.min(100, Math.max(0, Math.round(score)));
}

export function gaugeLevel(score: number): GaugeLevel {
  const value = clampScore(score);
  if (value >= GAUGE_THRESHOLDS.good) return { tone: "ok", label: "Bon" };
  if (value >= GAUGE_THRESHOLDS.fair) return { tone: "warn", label: "À améliorer" };
  return { tone: "bad", label: "Insuffisant" };
}

/** Classes de couleur (texte, trait, fond de barre) pour chaque niveau de jauge. */
export const GAUGE_TONE_CLASSES: Record<GaugeTone, { text: string; stroke: string; bar: string }> = {
  ok: { text: "text-ok", stroke: "stroke-ok", bar: "bg-ok" },
  warn: { text: "text-warning", stroke: "stroke-warning", bar: "bg-warning" },
  bad: { text: "text-urgent", stroke: "stroke-urgent", bar: "bg-urgent" },
};

/** Longueur du trait d'un arc de jauge pour une note, sur une circonférence donnée. */
export function arcLength(score: number, circumference: number): number {
  return (clampScore(score) / 100) * circumference;
}

/* -------------------------------------------------------------------------- */
/* Sujets                                                                      */
/* -------------------------------------------------------------------------- */

/** Sujets triés du moins bien couvert au mieux couvert (à note égale : ordre d'origine). */
export function sortTopicsByScore(topics: readonly TopicScore[]): TopicScore[] {
  return topics
    .map((topic, position) => ({ topic, position }))
    .sort((a, b) => a.topic.score - b.topic.score || a.position - b.position)
    .map((entry) => entry.topic);
}

export function coverageLabel(covered: boolean): string {
  return covered ? "Couvert" : "Non couvert";
}

/** Libellé d'un sujet du brief ; à défaut, l'identifiant lui-même. */
export function topicLabel(brief: Pick<ContentBrief, "topics">, topicId: string): string {
  return brief.topics.find((t) => t.id === topicId)?.label ?? topicId;
}

export interface MissingTopic {
  id: string;
  label: string;
  terms: string[];
}

/** Sujets manquants avec leurs libellés et termes suggérés (pris dans le brief). */
export function resolveMissingTopics(brief: Pick<ContentBrief, "topics">, missingIds: readonly string[]): MissingTopic[] {
  return missingIds.map((id) => {
    const topic = brief.topics.find((t) => t.id === id);
    return { id, label: topic?.label ?? id, terms: topic ? [...topic.terms] : [] };
  });
}

export interface LegendEntry {
  /** Identifiant du sujet, `null` pour les phrases sans sujet. */
  topicId: string | null;
  label: string;
  count: number;
}

/**
 * Légende des sujets surlignés : un élément par sujet présent dans le texte, dans l'ordre du brief,
 * puis les phrases sans sujet (ou d'un sujet absent du brief) regroupées sous « Autres phrases ».
 * Les sujets sans aucune phrase sont omis.
 */
export function buildLegend(brief: Pick<ContentBrief, "topics">, sentences: readonly Pick<HighlightedSentence, "topicId">[]): LegendEntry[] {
  const counts = new Map<string, number>();
  let others = 0;
  for (const s of sentences) {
    if (s.topicId !== null && brief.topics.some((t) => t.id === s.topicId)) {
      counts.set(s.topicId, (counts.get(s.topicId) ?? 0) + 1);
    } else {
      others += 1;
    }
  }
  const entries: LegendEntry[] = brief.topics
    .filter((t) => counts.has(t.id))
    .map((t) => ({ topicId: t.id, label: t.label, count: counts.get(t.id) ?? 0 }));
  if (others > 0) entries.push({ topicId: null, label: "Autres phrases", count: others });
  return entries;
}

/** « 1 phrase » / « 3 phrases ». */
export function sentenceCountLabel(count: number): string {
  return count === 1 ? "1 phrase" : `${count} phrases`;
}

/* -------------------------------------------------------------------------- */
/* Contrôles SEO                                                               */
/* -------------------------------------------------------------------------- */

export function checkStatusLabel(status: SeoCheckStatus): string {
  if (status === "pass") return "Validé";
  if (status === "warn") return "À améliorer";
  return "À corriger";
}

/** Symbole du statut (la couleur n'est jamais seule). */
export function checkStatusSymbol(status: SeoCheckStatus): string {
  if (status === "pass") return "✓";
  if (status === "warn") return "!";
  return "✕";
}

export const CHECK_STATUS_TEXT_CLASSES: Record<SeoCheckStatus, string> = {
  pass: "text-ok",
  warn: "text-warning",
  fail: "text-urgent",
};

/** Résumé « 7 sur 10 validés ». */
export function checksSummary(checks: readonly { status: SeoCheckStatus }[]): string {
  const passed = checks.filter((c) => c.status === "pass").length;
  return `${passed} sur ${checks.length} validé${passed > 1 ? "s" : ""}`;
}

/* -------------------------------------------------------------------------- */
/* Lisibilité                                                                  */
/* -------------------------------------------------------------------------- */

/** Rang (0 = très facile) d'un niveau de lisibilité dans l'échelle ; -1 si inconnu. */
export function readabilityLevelIndex(id: ReadabilityLevelId): number {
  return READABILITY_LEVELS.findIndex((l) => l.id === id);
}

/** Position (0-100 %) d'un indice sur une règle graduée de 0 (gauche) à 100 (droite), bornée. */
export function readabilityCursor(index: number): number {
  return clampScore(index);
}

/** Écart entre l'indice du texte et celui du top 10 (un indice plus haut = plus facile à lire). */
export function readabilityComparison(index: number, topAverage: number | null): string | null {
  if (topAverage === null || !Number.isFinite(topAverage) || !Number.isFinite(index)) return null;
  const gap = Math.round(index - topAverage);
  if (gap === 0) return "Au même niveau que le top 10";
  const points = Math.abs(gap) === 1 ? "1 point" : `${Math.abs(gap)} points`;
  return gap > 0 ? `${points} plus facile à lire que le top 10` : `${points} plus difficile à lire que le top 10`;
}

/** Indice arrondi pour l'affichage. */
export function formatIndex(value: number): string {
  return Number.isFinite(value) ? String(Math.round(value)) : "—";
}

/* -------------------------------------------------------------------------- */
/* Ton                                                                         */
/* -------------------------------------------------------------------------- */

/** Message d'écart entre le ton du texte et le ton visé. */
export function toneGapText(level: ToneLevel, target: ToneLevel): string {
  const gap = level - target;
  if (gap === 0) return "Conforme au ton visé";
  const n = Math.abs(gap);
  const unit = n === 1 ? "1 niveau" : `${n} niveaux`;
  return gap < 0 ? `${unit} plus familier que visé` : `${unit} plus soutenu que visé`;
}

/** Libellé court d'un cran de ton (« Neutre »). */
export function toneStepLabel(level: number): string {
  return TONE_LEVELS.find((t) => t.id === level)?.label ?? "Neutre";
}

/* -------------------------------------------------------------------------- */
/* Texte trop court pour la lisibilité et le ton                               */
/* -------------------------------------------------------------------------- */

/** Nombre de mots en dessous duquel l'indice de lisibilité et le ton ne signifient rien. */
export const MIN_WORDS_FOR_STYLE = 20;

/** Statistiques du texte qui justifient (ou non) un calcul de lisibilité et de ton. */
export interface TextStats {
  wordCount: number;
  /** Phrases du corps du texte (titres exclus). */
  bodySentenceCount: number;
}

/**
 * Statistiques à utiliser : celles du moteur de notes si on les a, sinon une estimation tirée des phrases des notes
 * (titres compris, donc moins stricte sur les phrases du corps).
 */
export function resolveTextStats(scores: Pick<ContentScores, "topics">, stats?: TextStats | null): TextStats {
  if (stats) return stats;
  const sentences = scores.topics.sentences;
  return { wordCount: sentences.reduce((sum, s) => sum + countWords(s.text), 0), bodySentenceCount: sentences.length };
}

/** Raison pour laquelle la lisibilité n'est pas affichée, ou `null` si le texte permet de la mesurer. */
export function readabilityNotice(stats: TextStats): string | null {
  if (stats.wordCount < MIN_WORDS_FOR_STYLE) return `Écrivez au moins ${MIN_WORDS_FOR_STYLE} mots pour mesurer la lisibilité.`;
  if (stats.bodySentenceCount === 0) return "Ajoutez des phrases (hors titres) pour mesurer la lisibilité.";
  return null;
}

/** Raison pour laquelle le ton n'est pas affiché, ou `null` si le texte permet de l'estimer. */
export function toneNotice(stats: TextStats): string | null {
  if (stats.wordCount < MIN_WORDS_FOR_STYLE) return `Écrivez au moins ${MIN_WORDS_FOR_STYLE} mots pour estimer le ton.`;
  if (stats.bodySentenceCount === 0) return "Ajoutez des phrases (hors titres) pour estimer le ton.";
  return null;
}

/** Les trois gestes les plus utiles : contrôles SEO en échec, puis sujets oubliés, puis contrôles à parfaire. Présentation seule. */
export function nextSteps(scores: ContentScores, brief: ContentBrief): string[] {
  const { checks } = scores.seo;
  return [
    ...checks.filter((c) => c.status === "fail").map((c) => `À corriger : ${c.label}`),
    ...resolveMissingTopics(brief, scores.topics.missingTopicIds).map((t) => `Sujet à traiter : ${t.label}`),
    ...checks.filter((c) => c.status === "warn").map((c) => `À améliorer : ${c.label}`),
  ].slice(0, 3);
}
