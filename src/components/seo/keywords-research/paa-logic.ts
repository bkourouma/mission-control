/**
 * Logique pure du panneau « Questions vues dans Google » (Mots-clés → Idées) : regroupement par mot-clé d'origine,
 * sélection, plan d'envoi vers le suivi ou la rédaction. Aucune dépendance à React ni au réseau.
 */
import { MAX_HANDOFF_KEYWORDS, handoffLimitMessage } from "@/components/seo/keywords-research/ideas-actions-logic";
import { normalizeKeyword, type HandoffTarget, type KeywordHandoff, type KeywordIdea } from "@/lib/seo/keywords-research/types";
import type { PaaQuestionDto } from "@/lib/seo/rank-paa-types";

export interface PaaGroup {
  keyword: string;
  questions: PaaQuestionDto[];
}

/** Questions groupées par mot-clé d'origine : groupes dont la question la plus récente est la plus proche d'abord ; l'ordre reçu est conservé dans un groupe. */
export function groupByKeyword(questions: readonly PaaQuestionDto[]): PaaGroup[] {
  const groups = new Map<string, { group: PaaGroup; latest: string }>();
  for (const q of questions) {
    const entry = groups.get(q.keyword);
    if (entry) {
      entry.group.questions.push(q);
      if (q.lastSeenAt > entry.latest) entry.latest = q.lastSeenAt;
    } else {
      groups.set(q.keyword, { group: { keyword: q.keyword, questions: [q] }, latest: q.lastSeenAt });
    }
  }
  return [...groups.values()].sort((a, b) => (a.latest < b.latest ? 1 : a.latest > b.latest ? -1 : a.group.keyword.localeCompare(b.group.keyword, "fr"))).map((e) => e.group);
}

export function toggleQuestion(selected: ReadonlySet<number>, id: number): Set<number> {
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** Sélection ramenée aux questions encore affichées. */
export function restrictQuestionSelection(selected: ReadonlySet<number>, questions: readonly PaaQuestionDto[]): Set<number> {
  const shown = new Set(questions.map((q) => q.id));
  return new Set([...selected].filter((id) => shown.has(id)));
}

/** Coche ou décoche tout un groupe : tout est coché si au moins une question du groupe ne l'était pas, sinon tout est décoché. */
export function toggleGroup(selected: ReadonlySet<number>, group: PaaGroup): Set<number> {
  const next = new Set(selected);
  const allSelected = group.questions.every((q) => next.has(q.id));
  for (const q of group.questions) {
    if (allSelected) next.delete(q.id);
    else next.add(q.id);
  }
  return next;
}

export type GroupSelectionState = "checked" | "indeterminate" | "empty";

export function groupSelectionState(selected: ReadonlySet<number>, group: PaaGroup): GroupSelectionState {
  const count = group.questions.filter((q) => selected.has(q.id)).length;
  if (count === 0) return "empty";
  return count === group.questions.length ? "checked" : "indeterminate";
}

export function selectedQuestions(questions: readonly PaaQuestionDto[], selected: ReadonlySet<number>): PaaQuestionDto[] {
  return questions.filter((q) => selected.has(q.id));
}

export function questionCountLabel(count: number): string {
  if (count <= 0) return "Aucune question";
  return `${new Intl.NumberFormat("fr-FR").format(count)} ${count > 1 ? "questions" : "question"}`;
}

export function selectedQuestionsLabel(count: number): string {
  if (count <= 0) return "Aucune question sélectionnée";
  return `${new Intl.NumberFormat("fr-FR").format(count)} ${count > 1 ? "questions sélectionnées" : "question sélectionnée"}`;
}

/** « Vue 1 fois » / « Vue 3 fois ». */
export function seenLabel(count: number): string {
  return count <= 1 ? "Vue 1 fois" : `Vue ${new Intl.NumberFormat("fr-FR").format(count)} fois`;
}

/** Une question vue comme un mot-clé pour réutiliser les actions existantes (aucune mesure de volume : champs vides). */
export function questionToIdea(question: PaaQuestionDto): KeywordIdea {
  const keyword = normalizeKeyword(question.question);
  return {
    keyword,
    volume: null,
    difficulty: null,
    difficultyLevel: null,
    intent: null,
    cpc: null,
    competition: null,
    wordCount: keyword ? keyword.split(" ").length : 0,
    serpFeatures: [],
  };
}

export type QuestionHandoffPlan = { ok: true; requests: KeywordHandoff[] } | { ok: false; message: string };

/**
 * Une demande d'envoi par question distincte. Le lieu et la langue sont ceux du relevé d'origine, à défaut ceux du site.
 * Même limite que les envois depuis le tableau des idées.
 */
export function planQuestionHandoff(to: HandoffTarget, questions: readonly PaaQuestionDto[], fallback: { locationCode: number; languageCode: string }): QuestionHandoffPlan {
  const byKeyword = new Map<string, KeywordHandoff>();
  for (const q of questions) {
    const keyword = questionToIdea(q).keyword;
    if (!keyword || byKeyword.has(keyword)) continue;
    byKeyword.set(keyword, { to, keyword, locationCode: q.locationCode ?? fallback.locationCode, languageCode: q.languageCode?.trim() || fallback.languageCode });
  }
  if (byKeyword.size === 0) return { ok: false, message: "Sélectionnez au moins une question dans la liste." };
  if (byKeyword.size > MAX_HANDOFF_KEYWORDS) return { ok: false, message: handoffLimitMessage(byKeyword.size).replace("mots-clés", "questions") };
  return { ok: true, requests: [...byKeyword.values()] };
}

/** Explication des boutons qui dépendent de la sélection ; nulle quand ils sont utilisables. */
export function questionSelectionHint(count: number): string | null {
  if (count <= 0) return "Cochez des questions pour pouvoir les suivre ou rédiger un contenu à partir d’elles.";
  if (count > MAX_HANDOFF_KEYWORDS) return handoffLimitMessage(count).replace("mots-clés", "questions");
  return null;
}
