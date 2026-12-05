/**
 * Contrat de la recherche de mots-clés (F13) : types, constantes, schémas de validation et petites fonctions pures.
 * Ce fichier est importé côté navigateur ET côté serveur : aucun import serveur (base, système de fichiers, réseau).
 * Les messages de validation sont en français (ils sont renvoyés tels quels en 400 par `apiHandler`).
 * Les chiffres venant de l'API sont toujours nullables : un chiffre inconnu n'est jamais remplacé par 0.
 */
import { z } from "zod";
import {
  KEYWORD_INTENTS,
  KEYWORD_INTENT_LABELS,
  SERP_FEATURES,
  SERP_FEATURE_LABELS,
  isKeywordIntent,
  isSerpFeature,
  type KeywordIntent,
  type SerpFeature,
} from "../rank-types";

// Vocabulaire déjà défini pour le suivi des positions : réexporté, jamais dupliqué.
export { KEYWORD_INTENTS, KEYWORD_INTENT_LABELS, SERP_FEATURES, SERP_FEATURE_LABELS, isKeywordIntent, isSerpFeature };
export type { KeywordIntent, SerpFeature };

/** Date au format ISO 8601 complet (« 2026-10-22T08:30:00.000Z »). */
export type IsoDateTime = string;

// ─────────────────────────────────────────────────────────────
// Limites
// ─────────────────────────────────────────────────────────────

/** Mots-clés de départ d'une stratégie de contenu. */
export const MAX_SEEDS = 5;
/** Longueur maximale d'un mot-clé (caractères). */
export const MAX_KEYWORD_LENGTH = 100;
export const MAX_LIST_NAME_LENGTH = 80;
export const MAX_TAG_LENGTH = 40;
export const MAX_NOTE_LENGTH = 500;
export const MAX_TAGS = 20;
/** Éléments ajoutés à une liste en une seule requête. */
export const MAX_ITEMS_PER_REQUEST = 500;
/** Mots à inclure, et mots à exclure, dans un filtre (chacun). */
export const MAX_FILTER_WORDS = 20;
/** Longueur maximale d'un mot à inclure ou à exclure. */
export const MAX_FILTER_WORD_LENGTH = 100;
/** Nombre de volumes mensuels d'une tendance. */
export const KEYWORD_TREND_MONTHS = 12;
/** Nombre de résultats de l'aperçu de la page de résultats. */
export const SERP_OVERVIEW_SIZE = 10;

// ─────────────────────────────────────────────────────────────
// Normalisation
// ─────────────────────────────────────────────────────────────

/** Mot-clé : forme Unicode composée (NFC), bords retirés, espaces compressés, minuscules. Seule implémentation du projet. */
export function normalizeKeyword(value: string): string {
  return value.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

/** Étiquette : mêmes règles que le mot-clé (« Marque  Phare » → « marque phare »). Vide si rien d'exploitable. */
export function normalizeTag(value: string): string {
  return normalizeKeyword(value);
}

/** Nombre de mots d'un mot-clé (séparés par des espaces). */
export function keywordWordCount(keyword: string): number {
  const text = keyword.trim();
  return text ? text.split(/\s+/).length : 0;
}

/** Minuscules sans accents, pour comparer des textes (mots à inclure ou exclure). */
function fold(value: string): string {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

// ─────────────────────────────────────────────────────────────
// Difficulté
// ─────────────────────────────────────────────────────────────

/** Les six tranches de difficulté, de la plus facile à la plus difficile. */
export const DIFFICULTY_LEVEL_IDS = ["very_easy", "easy", "doable", "hard", "very_hard", "extreme"] as const;
export type DifficultyLevelId = (typeof DIFFICULTY_LEVEL_IDS)[number];

/** Ton visuel indicatif d'une tranche (l'écran choisit les couleurs). */
export type DifficultyTone = "success" | "good" | "neutral" | "warning" | "danger" | "critical";

export interface DifficultyLevel {
  id: DifficultyLevelId;
  /** Borne basse incluse (entier). */
  min: number;
  /** Borne haute incluse (entier). */
  max: number;
  label: string;
  tone: DifficultyTone;
}

/**
 * Seuils : 0-14 très facile · 15-29 facile · 30-49 abordable · 50-69 difficile · 70-84 très difficile · 85-100 extrême.
 * La difficulté est arrondie à l'entier le plus proche avant le classement (14,5 → 15).
 */
export const DIFFICULTY_LEVELS: readonly DifficultyLevel[] = [
  { id: "very_easy", min: 0, max: 14, label: "Très facile", tone: "success" },
  { id: "easy", min: 15, max: 29, label: "Facile", tone: "good" },
  { id: "doable", min: 30, max: 49, label: "Abordable", tone: "neutral" },
  { id: "hard", min: 50, max: 69, label: "Difficile", tone: "warning" },
  { id: "very_hard", min: 70, max: 84, label: "Très difficile", tone: "danger" },
  { id: "extreme", min: 85, max: 100, label: "Extrême", tone: "critical" },
];

/** Tranche d'une difficulté : valeurs hors 0-100 ramenées dans l'intervalle ; inconnue ou non numérique → null. */
export function difficultyLevel(kd: number | null | undefined): DifficultyLevelId | null {
  if (typeof kd !== "number" || Number.isNaN(kd)) return null;
  const value = Math.round(Math.min(100, Math.max(0, kd)));
  return DIFFICULTY_LEVELS.find((level) => value >= level.min && value <= level.max)?.id ?? null;
}

/** Libellé français d'une tranche. */
export function difficultyLabel(id: DifficultyLevelId | null | undefined): string {
  return DIFFICULTY_LEVELS.find((level) => level.id === id)?.label ?? "Inconnue";
}

// ─────────────────────────────────────────────────────────────
// Fiche d'un mot-clé et aperçu de la page de résultats
// ─────────────────────────────────────────────────────────────

/** Fiche d'un mot-clé pour un lieu et une langue. Tout chiffre est nul quand l'API ne le fournit pas. */
export interface KeywordOverview {
  /** Mot-clé normalisé (minuscules, espaces compressés). */
  query: string;
  locationCode: number;
  languageCode: string;
  /** Volume mensuel moyen sur 12 mois ; nul si inconnu. */
  volume: number | null;
  /** Volume mondial ; nul si inconnu. */
  globalVolume: number | null;
  /** 12 volumes mensuels, du plus ancien au plus récent ; vide si inconnue (un mois inconnu vaut null). */
  trend: (number | null)[];
  /** Difficulté 0-100 ; nulle si inconnue. */
  difficulty: number | null;
  difficultyLevel: DifficultyLevelId | null;
  intent: KeywordIntent | null;
  /** Coût par clic, en dollars ; nul si inconnu. */
  cpc: number | null;
  /** Densité concurrentielle 0-1 ; nulle si inconnue. */
  competition: number | null;
  /** Éléments de la page de résultats ; vide si aucun ou inconnu. */
  serpFeatures: SerpFeature[];
  /** Trafic total estimé de la page classée 1re ; nul si inconnu. */
  trafficPotential: number | null;
  /** Sujet parent ; nul si inconnu. */
  parentTopic: string | null;
  collectedAt: IsoDateTime;
}

/** Une ligne de l'aperçu de la page de résultats. */
export interface SerpOverviewRow {
  position: number;
  url: string | null;
  domain: string | null;
  title: string | null;
  /** Trafic estimé de la page ; nul si inconnu. */
  estimatedTraffic: number | null;
  /** Nombre de mots-clés sur lesquels la page est classée ; nul si inconnu. */
  keywordsCount: number | null;
}

/** Aperçu des 10 premiers résultats pour un mot-clé. */
export interface KeywordSerpOverview {
  query: string;
  locationCode: number;
  languageCode: string;
  rows: SerpOverviewRow[];
  collectedAt: IsoDateTime;
}

// ─────────────────────────────────────────────────────────────
// Idées de mots-clés
// ─────────────────────────────────────────────────────────────

export const IDEA_MODE_IDS = ["broad", "phrase", "exact", "related", "suggestions", "questions"] as const;
export type IdeaMode = (typeof IDEA_MODE_IDS)[number];

export interface IdeaModeInfo {
  id: IdeaMode;
  label: string;
  description: string;
}

/** Modes de recherche d'idées, dans l'ordre d'affichage. */
export const IDEA_MODES: readonly IdeaModeInfo[] = [
  { id: "broad", label: "Large", description: "Les mots-clés qui contiennent tous les mots saisis, dans n'importe quel ordre." },
  { id: "phrase", label: "Expression", description: "Les mots-clés qui contiennent l'expression saisie, dans cet ordre." },
  { id: "exact", label: "Exacte", description: "Uniquement le mot-clé saisi, sans variante." },
  { id: "related", label: "Termes associés", description: "Les mots-clés proches du sujet, même sans les mots saisis." },
  { id: "suggestions", label: "Suggestions de saisie", description: "Les complétions proposées par les moteurs de recherche." },
  { id: "questions", label: "Questions", description: "Les questions que les internautes posent sur le sujet." },
];

export function isIdeaMode(value: unknown): value is IdeaMode {
  return typeof value === "string" && (IDEA_MODE_IDS as readonly string[]).includes(value);
}

export interface KeywordIdea {
  keyword: string;
  volume: number | null;
  difficulty: number | null;
  difficultyLevel: DifficultyLevelId | null;
  intent: KeywordIntent | null;
  cpc: number | null;
  competition: number | null;
  wordCount: number;
  serpFeatures: SerpFeature[];
  /** 12 volumes mensuels si l'API les fournit ; sinon absente. */
  trend?: (number | null)[];
  /** Sujet parent si l'API le fournit ; sinon absent. */
  parentTopic?: string | null;
}

export interface KeywordIdeasResult {
  mode: IdeaMode;
  /** Mot-clé de départ (normalisé). */
  seed: string;
  locationCode: number;
  languageCode: string;
  ideas: KeywordIdea[];
  /** Nombre total d'idées disponibles chez le fournisseur (peut dépasser `ideas.length`). */
  total: number;
  /** Coût estimé avant l'appel, en dollars. */
  estimatedCostUsd: number;
  /** Coût réellement facturé, en dollars (0 si servi par le cache). */
  actualCostUsd: number;
  /** Vrai si le résultat vient du cache (aucun coût). */
  fromCache: boolean;
  collectedAt: IsoDateTime;
}

// ─────────────────────────────────────────────────────────────
// Groupes automatiques
// ─────────────────────────────────────────────────────────────

export type ClusterLevel = 1 | 2 | 3;

/** Niveaux de groupe : 1 thème, 2 sous-thème, 3 groupe fin. */
export const CLUSTER_LEVELS: readonly { level: ClusterLevel; label: string }[] = [
  { level: 1, label: "Thème" },
  { level: 2, label: "Sous-thème" },
  { level: 3, label: "Groupe fin" },
];

export interface ClusterKeyword {
  keyword: string;
  volume: number | null;
  difficulty: number | null;
}

/** Groupe de mots-clés ; récursif sur trois niveaux au plus. */
export interface KeywordCluster {
  /** Identifiant stable : le même contenu donne le même identifiant. */
  id: string;
  level: ClusterLevel;
  label: string;
  /** Mots-clés rattachés directement à ce groupe. */
  keywords: ClusterKeyword[];
  /** Volume total des mots-clés du groupe et de ses enfants (volumes inconnus ignorés). */
  totalVolume: number;
  /** Difficulté moyenne (0-100) ; nulle si aucune difficulté connue. */
  averageDifficulty: number | null;
  children: KeywordCluster[];
}

// ─────────────────────────────────────────────────────────────
// Filtres
// ─────────────────────────────────────────────────────────────

export const SERP_FEATURE_MODES = ["all", "any"] as const;
/** « all » : tous les éléments demandés · « any » : au moins un. */
export type SerpFeatureMode = (typeof SERP_FEATURE_MODES)[number];

export const SERP_FEATURE_MODE_LABELS: Record<SerpFeatureMode, string> = {
  all: "Tous les éléments",
  any: "Au moins un élément",
};

/** Filtre de mots-clés. Un champ absent ne filtre rien ; une donnée inconnue (nulle) ne satisfait jamais un critère renseigné. */
export interface KeywordFilter {
  volumeMin?: number;
  volumeMax?: number;
  difficultyMin?: number;
  difficultyMax?: number;
  intents?: KeywordIntent[];
  cpcMin?: number;
  cpcMax?: number;
  wordsMin?: number;
  wordsMax?: number;
  /** Mots à inclure : le mot-clé doit tous les contenir (sans tenir compte de la casse ni des accents). */
  include?: string[];
  /** Mots à exclure : le mot-clé ne doit en contenir aucun. */
  exclude?: string[];
  serpFeatures?: SerpFeature[];
  /** Mode de `serpFeatures` ; « any » si absent. */
  serpFeaturesMode?: SerpFeatureMode;
}

const num = (message: string) => z.number({ error: message }).finite(message);

const rangeOrder = (min: number | undefined, max: number | undefined) => min === undefined || max === undefined || min <= max;

const DIFFICULTY_RANGE_ERROR_MIN = "La difficulté minimale doit être comprise entre 0 et 100.";
const DIFFICULTY_RANGE_ERROR_MAX = "La difficulté maximale doit être comprise entre 0 et 100.";

const filterWord = z
  .string({ error: "Un mot à inclure ou à exclure est invalide." })
  .transform((value) => normalizeKeyword(value))
  .refine((value) => value.length > 0, "Un mot à inclure ou à exclure est vide.")
  .refine((value) => value.length <= MAX_FILTER_WORD_LENGTH, `Un mot à inclure ou à exclure dépasse ${MAX_FILTER_WORD_LENGTH} caractères.`);

const filterWords = (label: string) =>
  z
    .array(filterWord, { error: `La liste des mots à ${label} est invalide.` })
    .max(MAX_FILTER_WORDS, `Au plus ${MAX_FILTER_WORDS} mots à ${label}.`);

export const keywordFilterSchema = z
  .object({
    volumeMin: num("Le volume minimal est invalide.").min(0, "Le volume minimal ne peut pas être négatif.").optional(),
    volumeMax: num("Le volume maximal est invalide.").min(0, "Le volume maximal ne peut pas être négatif.").optional(),
    difficultyMin: num("La difficulté minimale est invalide.").min(0, DIFFICULTY_RANGE_ERROR_MIN).max(100, DIFFICULTY_RANGE_ERROR_MIN).optional(),
    difficultyMax: num("La difficulté maximale est invalide.").min(0, DIFFICULTY_RANGE_ERROR_MAX).max(100, DIFFICULTY_RANGE_ERROR_MAX).optional(),
    intents: z
      .array(z.enum(KEYWORD_INTENTS, { error: "Une intention de recherche est invalide." }), { error: "La liste des intentions est invalide." })
      .max(KEYWORD_INTENTS.length, "Trop d'intentions de recherche.")
      .optional(),
    cpcMin: num("Le CPC minimal est invalide.").min(0, "Le CPC minimal ne peut pas être négatif.").optional(),
    cpcMax: num("Le CPC maximal est invalide.").min(0, "Le CPC maximal ne peut pas être négatif.").optional(),
    wordsMin: z
      .number({ error: "Le nombre de mots minimal est invalide." })
      .int("Le nombre de mots minimal doit être entier.")
      .min(1, "Le nombre de mots minimal doit valoir au moins 1.")
      .max(50, "Le nombre de mots minimal est trop grand.")
      .optional(),
    wordsMax: z
      .number({ error: "Le nombre de mots maximal est invalide." })
      .int("Le nombre de mots maximal doit être entier.")
      .min(1, "Le nombre de mots maximal doit valoir au moins 1.")
      .max(50, "Le nombre de mots maximal est trop grand.")
      .optional(),
    include: filterWords("inclure").optional(),
    exclude: filterWords("exclure").optional(),
    serpFeatures: z
      .array(z.enum(SERP_FEATURES, { error: "Un élément de la page de résultats est invalide." }), { error: "La liste des éléments de la page de résultats est invalide." })
      .max(SERP_FEATURES.length, "Trop d'éléments de la page de résultats.")
      .optional(),
    serpFeaturesMode: z.enum(SERP_FEATURE_MODES, { error: "Le mode des éléments de la page de résultats est invalide." }).optional(),
  })
  .superRefine((v, ctx) => {
    const pairs: [string, number | undefined, number | undefined, string][] = [
      ["volumeMin", v.volumeMin, v.volumeMax, "Le volume minimal dépasse le volume maximal."],
      ["difficultyMin", v.difficultyMin, v.difficultyMax, "La difficulté minimale dépasse la difficulté maximale."],
      ["cpcMin", v.cpcMin, v.cpcMax, "Le CPC minimal dépasse le CPC maximal."],
      ["wordsMin", v.wordsMin, v.wordsMax, "Le nombre de mots minimal dépasse le nombre de mots maximal."],
    ];
    for (const [path, min, max, message] of pairs) {
      if (!rangeOrder(min, max)) ctx.addIssue({ code: "custom", path: [path], message });
    }
  });

export type ParsedKeywordFilter = { ok: true; filter: KeywordFilter } | { ok: false; error: string };

/** Valide un filtre venu de l'extérieur (corps de requête, paramètres d'URL décodés). Les clés vides (null) sont ignorées. */
export function parseKeywordFilter(input: unknown): ParsedKeywordFilter {
  if (input === undefined || input === null) return { ok: true, filter: {} };
  if (typeof input !== "object" || Array.isArray(input)) return { ok: false, error: "Le filtre est invalide." };
  const cleaned = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== null && value !== undefined));
  const parsed = keywordFilterSchema.safeParse(cleaned);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Le filtre est invalide." };
  return { ok: true, filter: parsed.data as KeywordFilter };
}

/** Champs communs sur lesquels un filtre s'applique (fiche, idée, élément de liste, ligne d'export). */
export interface FilterableKeywordRow {
  keyword: string;
  volume?: number | null;
  difficulty?: number | null;
  intent?: KeywordIntent | null;
  cpc?: number | null;
  /** Calculé depuis `keyword` quand il est absent. */
  wordCount?: number | null;
  serpFeatures?: readonly SerpFeature[] | null;
}

function inRange(value: number | null | undefined, min: number | undefined, max: number | undefined): boolean {
  if (min === undefined && max === undefined) return true;
  if (typeof value !== "number" || Number.isNaN(value)) return false;
  return (min === undefined || value >= min) && (max === undefined || value <= max);
}

/** Vrai si la ligne satisfait le filtre. */
export function matchesKeywordFilter(row: FilterableKeywordRow, filter: KeywordFilter): boolean {
  if (!inRange(row.volume, filter.volumeMin, filter.volumeMax)) return false;
  if (!inRange(row.difficulty, filter.difficultyMin, filter.difficultyMax)) return false;
  if (!inRange(row.cpc, filter.cpcMin, filter.cpcMax)) return false;
  if (!inRange(typeof row.wordCount === "number" ? row.wordCount : keywordWordCount(row.keyword), filter.wordsMin, filter.wordsMax)) return false;
  if (filter.intents && filter.intents.length > 0 && (!row.intent || !filter.intents.includes(row.intent))) return false;
  const text = fold(row.keyword);
  if (filter.include?.some((word) => !text.includes(fold(word)))) return false;
  if (filter.exclude?.some((word) => fold(word) && text.includes(fold(word)))) return false;
  if (filter.serpFeatures && filter.serpFeatures.length > 0) {
    const present = new Set(row.serpFeatures ?? []);
    const hit = (feature: SerpFeature) => present.has(feature);
    const ok = filter.serpFeaturesMode === "all" ? filter.serpFeatures.every(hit) : filter.serpFeatures.some(hit);
    if (!ok) return false;
  }
  return true;
}

/** Applique un filtre à des lignes (l'ordre est conservé, le tableau d'origine n'est pas modifié). */
export function applyKeywordFilter<T extends FilterableKeywordRow>(rows: readonly T[], filter: KeywordFilter): T[] {
  return rows.filter((row) => matchesKeywordFilter(row, filter));
}

// ─────────────────────────────────────────────────────────────
// Requête de recherche
// ─────────────────────────────────────────────────────────────

/** Contrôles interdits (les espaces, tabulations et retours à la ligne sont simplement compressés). */
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;

/** Mot-clé saisi → forme normalisée ; 1 à 100 caractères, sans caractère de contrôle. */
const keywordField = (requiredMessage = "Indiquez un mot-clé.") =>
  z
    .string({ error: requiredMessage })
    .refine((value) => !CONTROL_CHARS.test(value), "Le mot-clé contient des caractères interdits.")
    .transform((value) => normalizeKeyword(value))
    .refine((value) => value.length > 0, requiredMessage)
    .refine((value) => value.length <= MAX_KEYWORD_LENGTH, `Le mot-clé ne doit pas dépasser ${MAX_KEYWORD_LENGTH} caractères.`);

const locationCodeField = z
  .number({ error: "Le code du lieu est invalide." })
  .int("Le code du lieu est invalide.")
  .positive("Le code du lieu est invalide.");

const languageCodeField = z
  .string({ error: "Le code de la langue est invalide." })
  .transform((value) => value.trim().toLowerCase())
  .refine((value) => /^[a-z]{2,3}(-[a-z]{2,4})?$/.test(value), "Le code de la langue est invalide (ex. fr).");

export interface KeywordSearchParams {
  query: string;
  locationCode: number;
  languageCode: string;
}

export const keywordSearchParamsSchema = z.object({
  query: keywordField(),
  locationCode: locationCodeField,
  languageCode: languageCodeField,
});

// ─────────────────────────────────────────────────────────────
// Stratégie de contenu
// ─────────────────────────────────────────────────────────────

export const CONTENT_STRATEGY_STATUSES = ["PENDING", "RUNNING", "DONE", "FAILED"] as const;
export type ContentStrategyStatus = (typeof CONTENT_STRATEGY_STATUSES)[number];

export const CONTENT_STRATEGY_STATUS_LABELS: Record<ContentStrategyStatus, string> = {
  PENDING: "En attente",
  RUNNING: "En cours",
  DONE: "Terminée",
  FAILED: "Échouée",
};

export function isContentStrategyStatus(value: unknown): value is ContentStrategyStatus {
  return typeof value === "string" && (CONTENT_STRATEGY_STATUSES as readonly string[]).includes(value);
}

export interface StrategyKeyword {
  keyword: string;
  volume: number | null;
  difficulty: number | null;
}

export interface StrategyPillar extends StrategyKeyword {
  /** Adresses présentes dans les 10 premiers résultats de plusieurs mots-clés du sujet. */
  sharedUrls: string[];
}

export interface StrategyTopic {
  /** Identifiant stable du sujet. */
  id: string;
  label: string;
  /** Tous les mots-clés du sujet (pilier compris), hors pages de soutien. */
  keywords: StrategyKeyword[];
  pillar: StrategyPillar;
  subpages: StrategyKeyword[];
  /**
   * Format 2 : mots-clés isolés (aucun sujet à eux) rattachés à ce sujet, le plus proche, comme pages de soutien.
   * Absent des stratégies enregistrées avant ce format.
   */
  supports?: StrategyKeyword[];
}

/** Mot-clé écarté du plan parce qu'il ne correspond ni aux mots-clés de départ ni à la fiche du site. */
export interface StrategyDiscardedKeyword extends StrategyKeyword {
  /** Raison en français, affichée telle quelle. */
  reason: string;
}

/** Format du résultat produit aujourd'hui (pertinence, regroupement par mots communs, rôles des pages). */
export const CONTENT_STRATEGY_RESULT_VERSION = 2;

/** Nombre de mots-clés à partir duquel un sujet justifie une page pilier. */
export const STRATEGY_PILLAR_MIN_KEYWORDS = 3;

/**
 * Rôle de la page principale d'un sujet, d'après son nombre de mots-clés (pages de soutien non comprises) :
 *  - `pillar` : au moins `minKeywords` mots-clés, une page pilier et ses sous-pages ;
 *  - `main` : 2 mots-clés, une page principale et une sous-page (pas assez pour une page pilier) ;
 *  - `single` : un seul mot-clé, une page unique.
 * S'applique aussi aux stratégies enregistrées avant le format 2 (un sujet d'un seul mot-clé n'y est plus « pilier »).
 */
export type StrategyPageRole = "pillar" | "main" | "single";

export function strategyPageRole(keywordCount: number, minKeywords: number = STRATEGY_PILLAR_MIN_KEYWORDS): StrategyPageRole {
  const min = Number.isFinite(minKeywords) && minKeywords >= 2 ? Math.floor(minKeywords) : STRATEGY_PILLAR_MIN_KEYWORDS;
  if (keywordCount >= min) return "pillar";
  return keywordCount >= 2 ? "main" : "single";
}

export interface ContentStrategyResult {
  seeds: string[];
  topics: StrategyTopic[];
  /**
   * Mots-clés sans sujet. Format 1 : ceux dont les 10 premiers résultats n'ont pu être lus. Format 2 : les mots-clés
   * isolés sans sujet proche, à traiter « à part ».
   */
  unassigned: StrategyKeyword[];
  /**
   * Seuil de similarité utilisé : nombre minimal d'adresses communes dans les 10 premiers résultats
   * pour que deux mots-clés soient réunis dans un même sujet.
   */
  similarity: number;
  generatedAt: IsoDateTime;
  /** Format du résultat : absent = 1 (un sujet par recoupement des résultats, sans filtre de pertinence). */
  version?: number;
  /** Format 2 : mots-clés hors sujet, exclus du plan, avec la raison. */
  discarded?: StrategyDiscardedKeyword[];
  /** Format 2 : seuil de mots-clés d'une page pilier utilisé pour ce résultat. */
  pillarMinKeywords?: number;
}

export interface ContentStrategyDto {
  id: string;
  siteId: string;
  seeds: string[];
  locationCode: number;
  languageCode: string;
  status: ContentStrategyStatus;
  /** Nul tant que le calcul n'est pas terminé. */
  result: ContentStrategyResult | null;
  /** Dépense DataForSEO de cette stratégie, en dollars. */
  costUsd: number;
  /** Message en français, sans secret ; nul sauf en cas d'échec. */
  error: string | null;
  createdAt: IsoDateTime;
  completedAt: IsoDateTime | null;
}

export interface ContentStrategyRequest {
  seeds: string[];
  locationCode: number;
  languageCode: string;
}

export const contentStrategyRequestSchema = z.object({
  seeds: z
    .array(keywordField("Un mot-clé de départ est vide."), { error: `Indiquez 1 à ${MAX_SEEDS} mots-clés de départ.` })
    .min(1, `Indiquez 1 à ${MAX_SEEDS} mots-clés de départ.`)
    .max(MAX_SEEDS, `Indiquez 1 à ${MAX_SEEDS} mots-clés de départ.`)
    .refine((seeds) => new Set(seeds).size === seeds.length, "Chaque mot-clé de départ ne peut être indiqué qu'une fois."),
  locationCode: locationCodeField,
  languageCode: languageCodeField,
});

// ─────────────────────────────────────────────────────────────
// Listes enregistrées
// ─────────────────────────────────────────────────────────────

/** Résumé d'une liste (écran des listes). */
export interface KeywordListSummary {
  id: string;
  name: string;
  tags: string[];
  itemCount: number;
  updatedAt: IsoDateTime;
}

export interface KeywordListDto extends KeywordListSummary {
  /** Nul pour une liste qui n'est rattachée à aucun site. */
  siteId: string | null;
  createdAt: IsoDateTime;
}

export interface KeywordListItemDto {
  id: string;
  listId: string;
  keyword: string;
  locationCode: number;
  locationLabel: string | null;
  languageCode: string;
  /** Chiffres figés à l'ajout ; nuls si inconnus. */
  data: KeywordOverview | null;
  /** Date de ces chiffres. */
  dataAt: IsoDateTime | null;
  tags: string[];
  note: string | null;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
}

const tagField = z
  .string({ error: "Une étiquette est invalide." })
  .refine((value) => normalizeTag(value).length <= MAX_TAG_LENGTH, `Une étiquette ne doit pas dépasser ${MAX_TAG_LENGTH} caractères.`)
  .transform((value) => normalizeTag(value));

/** Liste d'étiquettes : normalisées, sans vide ni doublon, 20 au plus. */
const tagsField = z
  .array(tagField, { error: "La liste des étiquettes est invalide." })
  .max(MAX_TAGS, `Au plus ${MAX_TAGS} étiquettes.`)
  .transform((tags) => [...new Set(tags.filter(Boolean))]);

const noteField = z
  .string({ error: "La note est invalide." })
  .max(MAX_NOTE_LENGTH, `La note ne doit pas dépasser ${MAX_NOTE_LENGTH} caractères.`);

const listNameField = z
  .string({ error: "Indiquez le nom de la liste." })
  .transform((value) => value.trim().replace(/\s+/g, " "))
  .refine((value) => value.length > 0, "Indiquez le nom de la liste.")
  .refine((value) => value.length <= MAX_LIST_NAME_LENGTH, `Le nom de la liste ne doit pas dépasser ${MAX_LIST_NAME_LENGTH} caractères.`);

export const createKeywordListSchema = z.object({
  name: listNameField,
  tags: tagsField.optional().transform((v) => v ?? []),
});

export const updateKeywordListSchema = z
  .object({ name: listNameField.optional(), tags: tagsField.optional() })
  .refine((v) => v.name !== undefined || v.tags !== undefined, "Indiquez le nom ou les étiquettes à modifier.");

const nullableNumber = z.number().finite().nullable();

/** Fiche figée dans une liste : tolérante (chiffres nullables), bornée. */
export const keywordOverviewSchema = z.object({
  query: z.string().max(MAX_KEYWORD_LENGTH),
  locationCode: z.number().int(),
  languageCode: z.string().max(16),
  volume: nullableNumber,
  globalVolume: nullableNumber,
  trend: z.array(nullableNumber).max(KEYWORD_TREND_MONTHS),
  difficulty: nullableNumber,
  difficultyLevel: z.enum(DIFFICULTY_LEVEL_IDS).nullable(),
  intent: z.enum(KEYWORD_INTENTS).nullable(),
  cpc: nullableNumber,
  competition: nullableNumber,
  serpFeatures: z.array(z.enum(SERP_FEATURES)).max(SERP_FEATURES.length),
  trafficPotential: nullableNumber,
  parentTopic: z.string().max(MAX_KEYWORD_LENGTH * 2).nullable(),
  collectedAt: z.string().max(40),
});

const listItemInput = z.object({
  keyword: keywordField(),
  locationCode: locationCodeField,
  languageCode: languageCodeField,
  locationLabel: z.string().trim().max(120, "Le nom du lieu est trop long.").nullable().optional(),
  data: keywordOverviewSchema.nullable().optional(),
  tags: tagsField.optional().transform((v) => v ?? []),
  note: noteField.nullable().optional(),
});

export type AddListItemInput = z.output<typeof listItemInput>;

export const addListItemsSchema = z.object({
  items: z
    .array(listItemInput, { error: "La liste des mots-clés à ajouter est invalide." })
    .min(1, "Indiquez au moins un mot-clé à ajouter.")
    .max(MAX_ITEMS_PER_REQUEST, `Au plus ${MAX_ITEMS_PER_REQUEST} mots-clés peuvent être ajoutés à la fois.`),
});

export const updateListItemSchema = z
  .object({ tags: tagsField.optional(), note: noteField.nullable().optional() })
  .refine((v) => v.tags !== undefined || v.note !== undefined, "Indiquez les étiquettes ou la note à modifier.");

// ─────────────────────────────────────────────────────────────
// Envois en un clic
// ─────────────────────────────────────────────────────────────

/** Destinations : suivi des positions, assistant de rédaction ou tâche de blog du superviseur. */
export const HANDOFF_TARGETS = ["tracking", "writing", "supervisor_blog"] as const;
export type HandoffTarget = (typeof HANDOFF_TARGETS)[number];

export const HANDOFF_TARGET_LABELS: Record<HandoffTarget, string> = {
  tracking: "Suivre les positions",
  writing: "Rédiger un contenu",
  supervisor_blog: "Ajouter au blog (Superviseur)",
};

export interface KeywordHandoff {
  to: HandoffTarget;
  keyword: string;
  locationCode: number;
  languageCode: string;
}

export const keywordHandoffSchema = z.object({
  to: z.enum(HANDOFF_TARGETS, { error: "La destination est invalide." }),
  keyword: keywordField(),
  locationCode: locationCodeField,
  languageCode: languageCodeField,
});

// ─────────────────────────────────────────────────────────────
// Export
// ─────────────────────────────────────────────────────────────

export const KEYWORD_EXPORT_COLUMN_IDS = [
  "keyword",
  "volume",
  "globalVolume",
  "difficulty",
  "difficultyLevel",
  "intent",
  "cpc",
  "competition",
  "wordCount",
  "serpFeatures",
  "trafficPotential",
  "parentTopic",
  "locationCode",
  "languageCode",
  "tags",
  "note",
  "collectedAt",
] as const;
export type KeywordExportColumn = (typeof KEYWORD_EXPORT_COLUMN_IDS)[number];

export interface KeywordExportColumnInfo {
  id: KeywordExportColumn;
  label: string;
  /** Colonne numérique (alignée à droite, format numérique en XLSX). */
  numeric: boolean;
}

/** Colonnes exportables, dans l'ordre des fichiers CSV et XLSX. */
export const KEYWORD_EXPORT_COLUMNS: readonly KeywordExportColumnInfo[] = [
  { id: "keyword", label: "Mot-clé", numeric: false },
  { id: "volume", label: "Volume mensuel", numeric: true },
  { id: "globalVolume", label: "Volume mondial", numeric: true },
  { id: "difficulty", label: "Difficulté", numeric: true },
  { id: "difficultyLevel", label: "Niveau de difficulté", numeric: false },
  { id: "intent", label: "Intention", numeric: false },
  { id: "cpc", label: "CPC (USD)", numeric: true },
  { id: "competition", label: "Concurrence", numeric: true },
  { id: "wordCount", label: "Nombre de mots", numeric: true },
  { id: "serpFeatures", label: "Éléments de la page de résultats", numeric: false },
  { id: "trafficPotential", label: "Potentiel de trafic", numeric: true },
  { id: "parentTopic", label: "Sujet parent", numeric: false },
  { id: "locationCode", label: "Code du lieu", numeric: true },
  { id: "languageCode", label: "Langue", numeric: false },
  { id: "tags", label: "Étiquettes", numeric: false },
  { id: "note", label: "Note", numeric: false },
  { id: "collectedAt", label: "Date des chiffres", numeric: false },
];

/** Colonnes cochées par défaut. */
export const DEFAULT_EXPORT_COLUMNS: readonly KeywordExportColumn[] = [
  "keyword",
  "volume",
  "difficulty",
  "intent",
  "cpc",
  "competition",
  "serpFeatures",
];

export function isKeywordExportColumn(value: unknown): value is KeywordExportColumn {
  return typeof value === "string" && (KEYWORD_EXPORT_COLUMN_IDS as readonly string[]).includes(value);
}
