/**
 * Édition d'un brief de contenu (logique pure, sans React ni réseau).
 *
 * Chaque opération renvoie un NOUVEAU brief : `{ ok: true, brief }`. Une saisie invalide renvoie
 * `{ ok: false, error }` (message français, à afficher sous le champ) et ne modifie rien.
 */
import { ApiError } from "@/lib/api-client";
import { formatQuoteUsd } from "@/lib/seo/ai-visibility/quote";
import type { BriefQuoteView } from "@/lib/seo/writing/brief-quote";
import { MAX_BRIEF_QUESTIONS, questionDetailsFor } from "@/lib/seo/writing/brief-questions";
import {
  BRIEF_AI_LIMITS,
  READABILITY_LEVELS,
  WORD_COUNT_BOUNDS,
  contentBriefSchema,
  isToneLevel,
  type BriefOutlineItem,
  type BriefQuestion,
  type BriefReading,
  type BriefTerm,
  type ContentBrief,
} from "@/lib/seo/writing/types";
import { costChangedMessage, isCostChangedError } from "./generation-logic";

export type BriefEdit = { ok: true; brief: ContentBrief } | { ok: false; error: string };

/** Longueurs maximales des textes saisis (alignées sur les sorties demandées au modèle). */
export const BRIEF_TEXT_LIMITS = { term: 80, question: 300, outlineTitle: 200, topicLabel: 120 } as const;

/** Nombre maximal de termes conseillés dans un brief. */
export const MAX_BRIEF_TERMS = 60;

/** Nombre d'occurrences maximal conseillé pour un terme. */
export const MAX_TERM_OCCURRENCES = 100;

export type WordCountField = "min" | "target" | "max";

export const WORD_COUNT_FIELD_LABELS: Record<WordCountField, string> = {
  min: "Longueur minimale",
  target: "Longueur visée",
  max: "Longueur maximale",
};

function fail(error: string): BriefEdit {
  return { ok: false, error };
}

function done(brief: ContentBrief): BriefEdit {
  return { ok: true, brief };
}

const nf = new Intl.NumberFormat("fr-FR");

/** Forme de comparaison d'un terme : sans accents, sans casse, espaces réduits. */
export function normalizeTermKey(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

function cleanText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/* -------------------------------------------------------------------------- */
/* Longueur                                                                    */
/* -------------------------------------------------------------------------- */

/** Change la longueur minimale, visée ou maximale. Refuse toute valeur qui romprait min ≤ visée ≤ max. */
export function setWordCount(brief: ContentBrief, field: WordCountField, value: number): BriefEdit {
  const label = WORD_COUNT_FIELD_LABELS[field].toLowerCase();
  if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value)) {
    return fail(`Saisissez un nombre entier de mots pour la ${label}.`);
  }
  const { min, max } = WORD_COUNT_BOUNDS;
  if (value < min || value > max) {
    return fail(`La ${label} doit être comprise entre ${nf.format(min)} et ${nf.format(max)} mots.`);
  }
  const next = { ...brief.wordCount, [field]: value };
  if (next.min > next.target) {
    return fail(field === "min" ? "La longueur minimale ne peut pas dépasser la longueur visée." : "La longueur visée ne peut pas être inférieure à la longueur minimale.");
  }
  if (next.target > next.max) {
    return fail(field === "max" ? "La longueur maximale ne peut pas être inférieure à la longueur visée." : "La longueur visée ne peut pas dépasser la longueur maximale.");
  }
  return done({ ...brief, wordCount: next });
}

/* -------------------------------------------------------------------------- */
/* Termes                                                                      */
/* -------------------------------------------------------------------------- */

function checkWeight(weight: number): string | null {
  if (typeof weight !== "number" || !Number.isFinite(weight) || weight < 0 || weight > 1) return "Le poids doit être compris entre 0 et 1.";
  return null;
}

function checkOccurrences(occurrences: number): string | null {
  if (typeof occurrences !== "number" || !Number.isInteger(occurrences) || occurrences < 0) return "Le nombre d'occurrences doit être un entier positif ou nul.";
  if (occurrences > MAX_TERM_OCCURRENCES) return `Le nombre d'occurrences ne peut pas dépasser ${MAX_TERM_OCCURRENCES}.`;
  return null;
}

function checkTermText(text: string): string | null {
  if (!text) return "Saisissez un terme.";
  if (text.length > BRIEF_TEXT_LIMITS.term) return `Un terme ne peut pas dépasser ${BRIEF_TEXT_LIMITS.term} caractères.`;
  return null;
}

/** Ajoute un terme (poids 0 à 1, occurrences ≥ 0). Un terme déjà présent (sans tenir compte de la casse ni des accents) est refusé. */
export function addTerm(brief: ContentBrief, term: string, weight = 0.5, occurrences = 1): BriefEdit {
  const text = cleanText(term);
  const error = checkTermText(text) ?? checkWeight(weight) ?? checkOccurrences(occurrences);
  if (error) return fail(error);
  const key = normalizeTermKey(text);
  if (brief.terms.some((t) => normalizeTermKey(t.term) === key)) return fail("Ce terme figure déjà dans la liste.");
  if (brief.terms.length >= MAX_BRIEF_TERMS) return fail(`Le brief ne peut pas contenir plus de ${MAX_BRIEF_TERMS} termes.`);
  return done({ ...brief, terms: [...brief.terms, { term: text, weight, occurrences }] });
}

/** Retire le terme situé à `index`. */
export function removeTerm(brief: ContentBrief, index: number): BriefEdit {
  if (!Number.isInteger(index) || index < 0 || index >= brief.terms.length) return fail("Ce terme n'existe plus.");
  return done({ ...brief, terms: brief.terms.filter((_, i) => i !== index) });
}

/** Modifie le texte, le poids ou les occurrences du terme situé à `index`. */
export function updateTerm(brief: ContentBrief, index: number, patch: Partial<BriefTerm>): BriefEdit {
  if (!Number.isInteger(index) || index < 0 || index >= brief.terms.length) return fail("Ce terme n'existe plus.");
  const current = brief.terms[index];
  const text = patch.term === undefined ? current.term : cleanText(patch.term);
  const weight = patch.weight === undefined ? current.weight : patch.weight;
  const occurrences = patch.occurrences === undefined ? current.occurrences : patch.occurrences;
  const error = checkTermText(text) ?? checkWeight(weight) ?? checkOccurrences(occurrences);
  if (error) return fail(error);
  const key = normalizeTermKey(text);
  if (brief.terms.some((t, i) => i !== index && normalizeTermKey(t.term) === key)) return fail("Ce terme figure déjà dans la liste.");
  return done({ ...brief, terms: brief.terms.map((t, i) => (i === index ? { term: text, weight, occurrences } : t)) });
}

/**
 * Copie triée du plus lourd au plus léger. À poids égal, l'ordre reçu est conservé : celui du brief construit, déjà classé par
 * importance (nombre de pages, puis occurrences), jamais l'ordre alphabétique. Ne modifie pas la liste reçue.
 */
export function sortTermsByWeight(terms: readonly BriefTerm[]): BriefTerm[] {
  return [...terms].sort((a, b) => b.weight - a.weight);
}

/* -------------------------------------------------------------------------- */
/* Questions                                                                   */
/* -------------------------------------------------------------------------- */

/** Une question saisie à la main reçoit l'origine « manual » : jamais présentée comme vue dans Google ni comme proposée par l'IA. */
export function addQuestion(brief: ContentBrief, question: string): BriefEdit {
  const text = cleanText(question);
  if (!text) return fail("Saisissez une question.");
  if (text.length > BRIEF_TEXT_LIMITS.question) return fail(`Une question ne peut pas dépasser ${BRIEF_TEXT_LIMITS.question} caractères.`);
  if (brief.questions.length >= MAX_BRIEF_QUESTIONS) return fail(`Le brief ne peut pas contenir plus de ${MAX_BRIEF_QUESTIONS} questions.`);
  const key = normalizeTermKey(text);
  if (brief.questions.some((q) => normalizeTermKey(q) === key)) return fail("Cette question figure déjà dans la liste.");
  const details = questionDetailsFor(brief.questions, brief.questionDetails);
  return done({ ...brief, questions: [...brief.questions, text], questionDetails: [...details, { text, origin: "manual", kind: "question" }] });
}

export function removeQuestion(brief: ContentBrief, index: number): BriefEdit {
  if (!Number.isInteger(index) || index < 0 || index >= brief.questions.length) return fail("Cette question n'existe plus.");
  const details = questionDetailsFor(brief.questions, brief.questionDetails);
  return done({ ...brief, questions: brief.questions.filter((_, i) => i !== index), questionDetails: details.filter((_, i) => i !== index) });
}

function moveInArray<T>(items: readonly T[], index: number, direction: -1 | 1): T[] | null {
  const target = index + direction;
  if (!Number.isInteger(index) || index < 0 || index >= items.length || target < 0 || target >= items.length) return null;
  const next = [...items];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

/** Déplace une question d'un cran vers le haut (-1) ou vers le bas (1). */
export function moveQuestion(brief: ContentBrief, index: number, direction: -1 | 1): BriefEdit {
  const questions = moveInArray(brief.questions, index, direction);
  if (!questions) return fail("Ce déplacement n'est pas possible.");
  const questionDetails = moveInArray(questionDetailsFor(brief.questions, brief.questionDetails), index, direction) ?? [];
  return done({ ...brief, questions, questionDetails });
}

/** Libellé du badge d'origine d'une question du brief. */
export function questionOriginLabel(detail: Pick<BriefQuestion, "origin" | "kind">): string {
  if (detail.origin === "manual") return "Ajoutée à la main";
  if (detail.origin !== "google") return "Proposée par l'IA";
  return detail.kind === "related_search" ? "Recherche associée dans Google" : "Vue dans Google";
}

/* -------------------------------------------------------------------------- */
/* Plan                                                                        */
/* -------------------------------------------------------------------------- */

export function addOutlineItem(brief: ContentBrief, level: 2 | 3, title: string): BriefEdit {
  const text = cleanText(title);
  if (level !== 2 && level !== 3) return fail("Le niveau d'un intertitre est H2 ou H3.");
  if (!text) return fail("Saisissez un intertitre.");
  if (text.length > BRIEF_TEXT_LIMITS.outlineTitle) return fail(`Un intertitre ne peut pas dépasser ${BRIEF_TEXT_LIMITS.outlineTitle} caractères.`);
  if (brief.outline.length >= BRIEF_AI_LIMITS.outline) return fail(`Le plan ne peut pas contenir plus de ${BRIEF_AI_LIMITS.outline} intertitres.`);
  return done({ ...brief, outline: [...brief.outline, { level, title: text }] });
}

export function removeOutlineItem(brief: ContentBrief, index: number): BriefEdit {
  if (!Number.isInteger(index) || index < 0 || index >= brief.outline.length) return fail("Cet intertitre n'existe plus.");
  return done({ ...brief, outline: brief.outline.filter((_, i) => i !== index) });
}

export function moveOutlineItem(brief: ContentBrief, index: number, direction: -1 | 1): BriefEdit {
  const outline = moveInArray(brief.outline, index, direction);
  if (!outline) return fail("Ce déplacement n'est pas possible.");
  return done({ ...brief, outline });
}

/** Passe un intertitre de H2 à H3 (ou l'inverse). */
export function setOutlineLevel(brief: ContentBrief, index: number, level: 2 | 3): BriefEdit {
  if (level !== 2 && level !== 3) return fail("Le niveau d'un intertitre est H2 ou H3.");
  if (!Number.isInteger(index) || index < 0 || index >= brief.outline.length) return fail("Cet intertitre n'existe plus.");
  return done({ ...brief, outline: brief.outline.map((item, i): BriefOutlineItem => (i === index ? { ...item, level } : item)) });
}

export function renameOutlineItem(brief: ContentBrief, index: number, title: string): BriefEdit {
  const text = cleanText(title);
  if (!Number.isInteger(index) || index < 0 || index >= brief.outline.length) return fail("Cet intertitre n'existe plus.");
  if (!text) return fail("Saisissez un intertitre.");
  if (text.length > BRIEF_TEXT_LIMITS.outlineTitle) return fail(`Un intertitre ne peut pas dépasser ${BRIEF_TEXT_LIMITS.outlineTitle} caractères.`);
  return done({ ...brief, outline: brief.outline.map((item, i) => (i === index ? { ...item, title: text } : item)) });
}

/* -------------------------------------------------------------------------- */
/* Ton et sujets                                                               */
/* -------------------------------------------------------------------------- */

export function setTone(brief: ContentBrief, tone: number): BriefEdit {
  if (!isToneLevel(tone)) return fail("Le ton visé est un niveau de 1 à 5.");
  return done({ ...brief, tone });
}

function topicIndex(brief: ContentBrief, topicId: string): number {
  return brief.topics.findIndex((t) => t.id === topicId);
}

export function addTopicTerm(brief: ContentBrief, topicId: string, term: string): BriefEdit {
  const i = topicIndex(brief, topicId);
  if (i < 0) return fail("Ce sujet n'existe plus.");
  const text = cleanText(term);
  const error = checkTermText(text);
  if (error) return fail(error);
  const topic = brief.topics[i];
  const key = normalizeTermKey(text);
  if (topic.terms.some((t) => normalizeTermKey(t) === key)) return fail("Ce terme figure déjà dans le sujet.");
  if (topic.terms.length >= BRIEF_AI_LIMITS.termsPerTopic) return fail(`Un sujet ne peut pas contenir plus de ${BRIEF_AI_LIMITS.termsPerTopic} termes.`);
  return done({ ...brief, topics: brief.topics.map((t, k) => (k === i ? { ...t, terms: [...t.terms, text] } : t)) });
}

export function removeTopicTerm(brief: ContentBrief, topicId: string, termIndex: number): BriefEdit {
  const i = topicIndex(brief, topicId);
  if (i < 0) return fail("Ce sujet n'existe plus.");
  if (!Number.isInteger(termIndex) || termIndex < 0 || termIndex >= brief.topics[i].terms.length) return fail("Ce terme n'existe plus.");
  return done({ ...brief, topics: brief.topics.map((t, k) => (k === i ? { ...t, terms: t.terms.filter((_, n) => n !== termIndex) } : t)) });
}

export function renameTopic(brief: ContentBrief, topicId: string, label: string): BriefEdit {
  const i = topicIndex(brief, topicId);
  if (i < 0) return fail("Ce sujet n'existe plus.");
  const text = cleanText(label);
  if (!text) return fail("Saisissez un nom de sujet.");
  if (text.length > BRIEF_TEXT_LIMITS.topicLabel) return fail(`Un nom de sujet ne peut pas dépasser ${BRIEF_TEXT_LIMITS.topicLabel} caractères.`);
  return done({ ...brief, topics: brief.topics.map((t, k) => (k === i ? { ...t, label: text } : t)) });
}

/* -------------------------------------------------------------------------- */
/* Lecture                                                                     */
/* -------------------------------------------------------------------------- */

/** Vrai quand le brief ne contient encore rien d'exploitable (ni terme, ni question, ni plan, ni sujet). */
export function isBriefEmpty(brief: ContentBrief): boolean {
  return brief.terms.length === 0 && brief.questions.length === 0 && brief.outline.length === 0 && brief.topics.length === 0;
}

function plural(count: number, one: string, many: string): string {
  return `${nf.format(count)} ${count > 1 ? many : one}`;
}

/** « 12 termes, 6 questions, 9 intertitres » (accord au singulier à 0 ou 1). */
export function briefSummary(brief: ContentBrief): string {
  return [
    plural(brief.terms.length, "terme", "termes"),
    plural(brief.questions.length, "question", "questions"),
    plural(brief.outline.length, "intertitre", "intertitres"),
  ].join(", ");
}

/** Libellé de la lisibilité visée, avec l'indice : « Assez facile (indice 62) ». */
export function readabilityTargetLabel(brief: ContentBrief): string {
  const label = READABILITY_LEVELS.find((l) => l.id === brief.readability.level)?.label ?? "Très difficile";
  const index = Number.isFinite(brief.readability.index) ? Math.round(brief.readability.index) : null;
  return index === null ? label : `${label} (indice ${nf.format(index)})`;
}

/* -------------------------------------------------------------------------- */
/* Devis                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Part d'un devis, en dollars, arrondie par excès au centime (« 0,03 $ ») : un majorant ne s'arrondit jamais vers le bas. C'est
 * la règle du total (`totalUsd`, somme des parts arrondies chacune ainsi par `buildBriefQuote`) : les lignes du devis et le
 * montant du bouton s'additionnent exactement.
 */
export function formatBriefUsd(usd: number): string {
  const v = Number.isFinite(usd) && usd > 0 ? Math.ceil(Math.round(usd * 1e6) / 1e4) / 100 : 0;
  return `${v.toFixed(2).replace(".", ",")} $`;
}

/**
 * Bilan de lecture joint à l'échec d'une construction à l'étape IA (corps `{ error, code: "brief_ai_failed", reading }`) : les
 * pages ont été lues mais le brief n'a pas été remplacé. Nul s'il manque, s'il est illisible ou s'il ne contient aucune adresse.
 */
export function failedBuildReading(error: unknown): BriefReading | null {
  if (!(error instanceof ApiError) || !error.body) return null;
  const raw = error.body.reading;
  if (!raw || typeof raw !== "object") return null;
  const parsed = contentBriefSchema.shape.reading.safeParse(raw);
  return parsed.success && parsed.data && parsed.data.pages.length > 0 ? (parsed.data as BriefReading) : null;
}

/** Libellé du bouton de confirmation : « Confirmer et lancer (0,03 $ au plus) ». */
export function briefQuoteConfirmLabel(quote: Pick<BriefQuoteView, "totalUsd">): string {
  return `Confirmer et lancer (${formatQuoteUsd(quote.totalUsd)} au plus)`;
}

const dateFormat = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric" });

/** Lignes du devis : relevé Google, IA, reste du plafond. */
export function briefQuoteLines(quote: BriefQuoteView): { label: string; value: string }[] {
  let serp: string;
  if (quote.serp.cached) {
    const date = quote.serp.collectedAt ? new Date(quote.serp.collectedAt) : null;
    const when = date && !Number.isNaN(date.getTime()) ? ` du ${dateFormat.format(date)}` : "";
    serp = `relevé en cache${when} : gratuit`;
  } else {
    serp = `nouveau relevé : ${formatBriefUsd(quote.serp.usd)} au plus`;
  }
  return [
    { label: "Résultats de Google", value: serp },
    { label: "IA", value: `${formatBriefUsd(quote.ai.usd)} au plus (nouvelle tentative comprise)` },
    { label: "Reste du plafond d'IA", value: quote.remainingAiUsd === null ? "inconnu" : `${formatQuoteUsd(quote.remainingAiUsd)} ce mois-ci` },
  ];
}

/**
 * Lit un devis du brief : `{ quote }` (réponse de `GET …/brief/devis`, corps d'un 409 `cost_changed`) ou le devis nu.
 * Nul si la forme n'est pas celle attendue.
 */
export function parseBriefQuote(payload: unknown): BriefQuoteView | null {
  if (!payload || typeof payload !== "object") return null;
  const raw = "quote" in payload ? (payload as { quote?: unknown }).quote : payload;
  if (!raw || typeof raw !== "object") return null;
  const q = raw as Partial<BriefQuoteView>;
  const money = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0;
  const ok =
    money(q.totalUsd) &&
    !!q.serp &&
    typeof q.serp === "object" &&
    money(q.serp.usd) &&
    typeof q.serp.cached === "boolean" &&
    !!q.ai &&
    typeof q.ai === "object" &&
    money(q.ai.usd) &&
    (q.remainingAiUsd === null || typeof q.remainingAiUsd === "number") &&
    (q.block === null || (typeof q.block === "object" && typeof q.block?.message === "string"));
  return ok ? (raw as BriefQuoteView) : null;
}

/** Lancement de la construction du brief ; `confirmed.maxCostUsd` : total du devis confirmé. Peut rejeter un 409 `cost_changed`. */
export type BriefBuild = (confirmed?: { maxCostUsd: number }) => void | Promise<void>;

/** État du devis affiché avant la construction du brief. */
export type BriefQuoteState =
  | { kind: "idle" }
  | { kind: "loading" }
  | {
      kind: "ready";
      quote: BriefQuoteView;
      /** Devis rechargé après un 409 `cost_changed` : « Le coût estimé a changé : … ». */
      notice?: string;
    }
  /** Démonstration : aucun appel, la confirmation lance la construction simulée. */
  | { kind: "demo" }
  | { kind: "error"; error: unknown };

/**
 * Clic sur « Construire le brief » : rien n'est lancé, le devis est demandé puis affiché (`ready`), ou l'erreur (`error`).
 * En démonstration, aucun appel : l'étape de confirmation s'affiche sans montant (`demo`). Sans lecteur de devis, la
 * construction part directement, comme avant.
 */
export async function requestBriefQuote(p: {
  demo?: boolean;
  loadQuote?: () => Promise<BriefQuoteView>;
  onBuild: BriefBuild;
  setState: (state: BriefQuoteState) => void;
}): Promise<void> {
  if (p.demo) {
    p.setState({ kind: "demo" });
    return;
  }
  if (!p.loadQuote) {
    await p.onBuild();
    return;
  }
  p.setState({ kind: "loading" });
  try {
    p.setState({ kind: "ready", quote: await p.loadQuote() });
  } catch (error) {
    p.setState({ kind: "error", error });
  }
}

/**
 * « Confirmer et lancer » : lance la construction avec le montant confirmé (refusé si le devis signale un obstacle). Si le
 * serveur répond 409 `cost_changed`, rien n'a été lancé : le devis à jour (joint à la réponse, sinon relu) est réaffiché
 * avec le message « Le coût estimé a changé : … ». Renvoie `false` si rien n'a été lancé faute de devis confirmable.
 */
export async function confirmBriefQuote(p: {
  state: BriefQuoteState;
  onBuild: BriefBuild;
  setState: (state: BriefQuoteState) => void;
  loadQuote?: () => Promise<BriefQuoteView>;
}): Promise<boolean> {
  if (p.state.kind === "demo") {
    p.setState({ kind: "idle" });
    await p.onBuild();
    return true;
  }
  if (p.state.kind !== "ready" || p.state.quote.block) return false;
  const confirmed = p.state.quote.totalUsd;
  p.setState({ kind: "idle" });
  try {
    await p.onBuild({ maxCostUsd: confirmed });
  } catch (error) {
    if (!isCostChangedError(error)) {
      p.setState({ kind: "error", error });
      return true;
    }
    let quote = parseBriefQuote(error.body ?? null);
    if (!quote && p.loadQuote) {
      try {
        quote = await p.loadQuote();
      } catch (reloadError) {
        p.setState({ kind: "error", error: reloadError });
        return true;
      }
    }
    if (!quote) {
      p.setState({ kind: "error", error });
      return true;
    }
    p.setState({ kind: "ready", quote, notice: costChangedMessage(formatQuoteUsd(quote.totalUsd), formatQuoteUsd(confirmed)) });
  }
  return true;
}
