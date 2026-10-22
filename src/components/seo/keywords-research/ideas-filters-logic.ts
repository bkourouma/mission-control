/**
 * Logique pure du panneau de filtres des idées : état de formulaire en texte, conversion vers le filtre,
 * validation (messages français du contrat), comptage des filtres actifs et saisie de listes de mots.
 */
import {
  KEYWORD_INTENTS,
  MAX_FILTER_WORDS,
  SERP_FEATURES,
  keywordFilterSchema,
  normalizeKeyword,
  type KeywordFilter,
  type KeywordIntent,
  type SerpFeature,
  type SerpFeatureMode,
} from "@/lib/seo/keywords-research/types";

/** Filtre vide : ne retire aucune idée. */
export const EMPTY_FILTER: KeywordFilter = {};

export const NUMERIC_FIELDS = ["volumeMin", "volumeMax", "difficultyMin", "difficultyMax", "cpcMin", "cpcMax", "wordsMin", "wordsMax"] as const;
export type NumericField = (typeof NUMERIC_FIELDS)[number];

/** État du formulaire : les nombres restent du texte tant qu'ils ne sont pas validés. */
export interface IdeasFilterForm {
  volumeMin: string;
  volumeMax: string;
  difficultyMin: string;
  difficultyMax: string;
  cpcMin: string;
  cpcMax: string;
  wordsMin: string;
  wordsMax: string;
  intents: KeywordIntent[];
  include: string[];
  exclude: string[];
  serpFeatures: SerpFeature[];
  serpFeaturesMode: SerpFeatureMode;
}

export type IdeasFilterField = keyof IdeasFilterForm;
export type IdeasFilterErrors = Partial<Record<IdeasFilterField, string>>;
export type FormToFilterResult = { ok: true; filter: KeywordFilter } | { ok: false; errors: IdeasFilterErrors };

export const EMPTY_FORM: IdeasFilterForm = {
  volumeMin: "",
  volumeMax: "",
  difficultyMin: "",
  difficultyMax: "",
  cpcMin: "",
  cpcMax: "",
  wordsMin: "",
  wordsMax: "",
  intents: [],
  include: [],
  exclude: [],
  serpFeatures: [],
  serpFeaturesMode: "any",
};

const numText = (v: number | undefined): string => (v === undefined || !Number.isFinite(v) ? "" : String(v).replace(".", ","));

/** Filtre → formulaire (les décimales s'écrivent avec la virgule). */
export function filterToForm(filter: KeywordFilter): IdeasFilterForm {
  return {
    volumeMin: numText(filter.volumeMin),
    volumeMax: numText(filter.volumeMax),
    difficultyMin: numText(filter.difficultyMin),
    difficultyMax: numText(filter.difficultyMax),
    cpcMin: numText(filter.cpcMin),
    cpcMax: numText(filter.cpcMax),
    wordsMin: numText(filter.wordsMin),
    wordsMax: numText(filter.wordsMax),
    intents: [...(filter.intents ?? [])],
    include: [...(filter.include ?? [])],
    exclude: [...(filter.exclude ?? [])],
    serpFeatures: [...(filter.serpFeatures ?? [])],
    serpFeaturesMode: filter.serpFeaturesMode ?? "any",
  };
}

/**
 * Texte saisi → nombre. Vide → undefined (aucun filtre). Les espaces (y compris insécables, pour les milliers) sont ignorés
 * et la virgule décimale est acceptée. Un texte qui n'est pas un nombre donne NaN (la validation le refuse).
 */
export function parseNumberText(text: string): number | undefined {
  const cleaned = text.replace(/[\s  ]/g, "").replace(",", ".");
  if (cleaned === "") return undefined;
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(cleaned)) return Number.NaN;
  return Number(cleaned);
}

/** Formulaire → filtre validé, ou erreurs par champ (premier message du contrat pour chaque champ). */
export function formToFilter(form: IdeasFilterForm): FormToFilterResult {
  const candidate: Record<string, unknown> = {};
  for (const field of NUMERIC_FIELDS) {
    const value = parseNumberText(form[field]);
    if (value !== undefined) candidate[field] = value;
  }
  if (form.intents.length > 0) candidate.intents = form.intents;
  if (form.include.length > 0) candidate.include = form.include;
  if (form.exclude.length > 0) candidate.exclude = form.exclude;
  if (form.serpFeatures.length > 0) {
    candidate.serpFeatures = form.serpFeatures;
    if (form.serpFeaturesMode === "all") candidate.serpFeaturesMode = "all";
  }
  const parsed = keywordFilterSchema.safeParse(candidate);
  if (parsed.success) return { ok: true, filter: parsed.data as KeywordFilter };
  const errors: IdeasFilterErrors = {};
  for (const issue of parsed.error.issues) {
    const field = issue.path[0];
    if (typeof field === "string" && field in EMPTY_FORM && !(field in errors)) {
      errors[field as IdeasFilterField] = issue.message;
    }
  }
  if (Object.keys(errors).length === 0) errors.volumeMin = parsed.error.issues[0]?.message ?? "Le filtre est invalide.";
  return { ok: false, errors };
}

const hasValue = (...values: (number | undefined)[]) => values.some((v) => v !== undefined);

/** Nombre de filtres actifs : un par critère renseigné (volume, difficulté, CPC, mots, intention, inclure, exclure, éléments). */
export function countActiveFilters(filter: KeywordFilter): number {
  let n = 0;
  if (hasValue(filter.volumeMin, filter.volumeMax)) n++;
  if (hasValue(filter.difficultyMin, filter.difficultyMax)) n++;
  if (hasValue(filter.cpcMin, filter.cpcMax)) n++;
  if (hasValue(filter.wordsMin, filter.wordsMax)) n++;
  if (filter.intents && filter.intents.length > 0) n++;
  if (filter.include && filter.include.length > 0) n++;
  if (filter.exclude && filter.exclude.length > 0) n++;
  if (filter.serpFeatures && filter.serpFeatures.length > 0) n++;
  return n;
}

/**
 * Mots séparés par des virgules ou des sauts de ligne : normalisés (minuscules, espaces compressés),
 * sans doublon ni mot vide, 20 au plus (les suivants sont ignorés).
 */
export function parseWordList(text: string): string[] {
  const out: string[] = [];
  for (const part of text.split(/[,\n\r]+/)) {
    const word = normalizeKeyword(part);
    if (word && !out.includes(word)) out.push(word);
    if (out.length >= MAX_FILTER_WORDS) break;
  }
  return out;
}

/** Ajoute les mots du texte à la liste existante (mêmes règles que `parseWordList`, limite totale de 20). */
export function addWords(current: readonly string[], text: string): string[] {
  const out = [...current];
  for (const word of parseWordList(text)) {
    if (out.length >= MAX_FILTER_WORDS) break;
    if (!out.includes(word)) out.push(word);
  }
  return out;
}

/** Retire un mot de la liste. */
export function removeWord(current: readonly string[], word: string): string[] {
  return current.filter((w) => w !== word);
}

/** Coche ou décoche une valeur en gardant l'ordre du vocabulaire. */
export function toggleInList<T extends string>(current: readonly T[], value: T, vocabulary: readonly T[]): T[] {
  const set = new Set(current);
  if (set.has(value)) set.delete(value);
  else set.add(value);
  return vocabulary.filter((v) => set.has(v));
}

export const INTENT_ORDER: readonly KeywordIntent[] = KEYWORD_INTENTS;
export const SERP_FEATURE_ORDER: readonly SerpFeature[] = SERP_FEATURES;

/** Clé de comparaison d'un filtre (pour détecter qu'il a changé depuis l'extérieur). */
export function filterSignature(filter: KeywordFilter): string {
  return JSON.stringify(filter, Object.keys(filter).sort());
}
