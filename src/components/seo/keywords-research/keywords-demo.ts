/**
 * Accès de démonstration à la recherche de mots-clés : aucune requête réseau, données françaises autour du
 * référencement, entièrement déterministes (les mêmes entrées donnent toujours les mêmes chiffres).
 *
 * Toute recherche aboutit : un mot-clé absent des jeux ci-dessous reçoit des chiffres calculés à partir d'une empreinte
 * de son texte, avec quelques valeurs inconnues (nulles) pour vérifier les affichages « — ».
 * Deux mots-clés servent à essayer les cas limites : « plafond » (plafond mensuel atteint) et « erreur » (service indisponible).
 */
import { ApiError } from "@/lib/api-client";
import { csvBlob, toCsv, type CellValue, type LogicColumn } from "@/components/seo/ui/data-table-logic";
import {
  LABS_CALLS,
  capReachedMessage,
  estimateIdeasCost,
  estimateKeywordCardCost,
  estimateStrategyCost,
  fingerprint,
  wouldExceedCap,
  type CostEstimate,
} from "@/lib/seo/keywords-research/cost";
import {
  DEFAULT_EXPORT_COLUMNS,
  KEYWORD_EXPORT_COLUMNS,
  KEYWORD_INTENT_LABELS,
  SERP_FEATURE_LABELS,
  applyKeywordFilter,
  difficultyLabel,
  difficultyLevel,
  keywordWordCount,
  normalizeKeyword,
  normalizeTag,
  type AddListItemInput,
  type ContentStrategyDto,
  type ContentStrategyRequest,
  type ContentStrategyResult,
  type IdeaMode,
  type KeywordCluster,
  type KeywordExportColumn,
  type KeywordHandoff,
  type KeywordIdea,
  type KeywordIntent,
  type KeywordListDto,
  type KeywordListItemDto,
  type KeywordListSummary,
  type KeywordOverview,
  type KeywordSearchParams,
  type KeywordSerpOverview,
  type SerpFeature,
  type SerpOverviewRow,
} from "@/lib/seo/keywords-research/types";
import type {
  AddItemsResult,
  IdeasQuery,
  KeywordCardData,
  KeywordExportFile,
  KeywordExportRequest,
  KeywordHandoffResult,
  IdeasFetched,
  KeywordListDetail,
  KeywordQuote,
  KeywordsApi,
  StrategyState,
} from "./api-types";
import { groupIdeasLocal } from "./demo-clusters";
import { LOCATION_OPTIONS } from "./location-options";

// ─────────────────────────────────────────────────────────────
// Constantes
// ─────────────────────────────────────────────────────────────

/** Date des chiffres de démonstration. */
export const DEMO_COLLECTED_AT = "2026-10-08T08:30:00.000Z";
/** Dépense DataForSEO du mois simulée, en dollars. */
export const DEMO_SPENT_USD = 3.42;
/** Plafond mensuel simulé, en dollars. */
export const DEMO_CAP_USD = 50;
/** Dépense simulée quand le mot-clé saisi est « plafond » : il ne reste presque rien sur le plafond. */
const DEMO_SPENT_AT_CAP_USD = 49.99;
/** Mot-clé qui simule un plafond atteint. */
export const DEMO_CAP_KEYWORD = "plafond";
/** Mot-clé qui simule un service indisponible. */
export const DEMO_ERROR_KEYWORD = "erreur";
/** Identifiant du document de rédaction proposé par les envois de démonstration. */
const DEMO_DOCUMENT_ID = "demo-doc-1";
/** Nombre minimal d'idées connues avant de compléter par des idées calculées. */
const MIN_KNOWN_IDEAS = 12;
/** Durée simulée d'une stratégie en cours, en millisecondes. */
const STRATEGY_DURATION_MS = 1500;
/** Nombre d'appels de lecture après lesquels une stratégie simulée est terminée. */
const STRATEGY_POLLS_TO_DONE = 2;

// ─────────────────────────────────────────────────────────────
// Outils : empreinte, hasard déterministe, texte
// ─────────────────────────────────────────────────────────────

/** Générateur pseudo-aléatoire déterministe (mulberry32) initialisé par une graine entière. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Minuscules sans accents. */
function fold(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Mots d'un texte, sans accents, pluriels simples ramenés au singulier. */
function stems(text: string): string[] {
  return fold(text)
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w));
}

function slugify(text: string): string {
  return fold(text).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "mots-cles";
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function randomFor(text: string): () => number {
  return seededRandom(parseInt(fingerprint(fold(text)), 16));
}

const round = (value: number, digits = 0): number => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

// ─────────────────────────────────────────────────────────────
// Chiffres calculés pour un mot-clé inconnu
// ─────────────────────────────────────────────────────────────

const INTENTS: readonly KeywordIntent[] = ["informational", "navigational", "commercial", "transactional"];
const FEATURES: readonly SerpFeature[] = ["ai_overview", "featured_snippet", "local_pack", "people_also_ask", "knowledge_graph", "images", "video"];
const SEASONALITY = [0.9, 0.94, 1, 1.04, 1.1, 1.02, 0.86, 0.8, 1.06, 1.14, 1.1, 0.98];

interface Metrics {
  volume: number | null;
  difficulty: number | null;
  intent: KeywordIntent | null;
  cpc: number | null;
  competition: number | null;
  serpFeatures: SerpFeature[];
}

/** Chiffres plausibles d'un mot-clé, calculés à partir de son texte seul. Certaines valeurs restent inconnues (nulles). */
function metricsFor(keyword: string): Metrics {
  const rand = randomFor(keyword);
  // Volume sur une échelle logarithmique de 10 à 20 000.
  const volume = rand() < 0.12 ? null : Math.max(10, Math.round(10 ** (1 + rand() * 3.3) / 10) * 10);
  const difficulty = rand() < 0.1 ? null : Math.round(rand() * 100);
  const intent = rand() < 0.1 ? null : (INTENTS[Math.floor(rand() * INTENTS.length)] ?? null);
  const cpc = rand() < 0.15 ? null : round(0.1 + rand() * 6, 2);
  const competition = rand() < 0.15 ? null : round(rand(), 2);
  const serpFeatures = FEATURES.filter(() => rand() < 0.25);
  return { volume, difficulty, intent, cpc, competition, serpFeatures };
}

/** Douze volumes mensuels autour du volume moyen, avec saisonnalité ; deux mois inconnus pour un mot-clé sur cinq. */
function trendFor(keyword: string, volume: number | null): (number | null)[] {
  if (volume === null) return [];
  const rand = randomFor(`tendance|${keyword}`);
  const values: (number | null)[] = SEASONALITY.map((factor) => Math.max(0, Math.round(volume * factor * (0.92 + rand() * 0.16))));
  if (rand() < 0.2) {
    values[Math.floor(rand() * 6)] = null;
    values[6 + Math.floor(rand() * 6)] = null;
  }
  return values;
}

// ─────────────────────────────────────────────────────────────
// Idées de démonstration
// ─────────────────────────────────────────────────────────────

type IntentCode = "i" | "n" | "c" | "t";
const INTENT_BY_CODE: Record<IntentCode, KeywordIntent> = {
  i: "informational",
  n: "navigational",
  c: "commercial",
  t: "transactional",
};
const FEATURE_BY_CODE: Record<string, SerpFeature> = {
  ai: "ai_overview",
  fs: "featured_snippet",
  loc: "local_pack",
  paa: "people_also_ask",
  kg: "knowledge_graph",
  img: "images",
  vid: "video",
};

/** [mot-clé, volume, difficulté, intention, CPC en dollars, concurrence 0-1, éléments de la page de résultats]. */
type IdeaRow = readonly [string, number | null, number | null, IntentCode | null, number | null, number | null, string];

const IDEA_ROWS: readonly IdeaRow[] = [
  // Audit SEO
  ["audit seo", 6600, 48, "c", 3.2, 0.62, "paa,fs,ai"],
  ["audit seo gratuit", 2400, 38, "c", 1.8, 0.45, "paa,ai"],
  ["audit seo site web", 590, 41, "c", 2.9, 0.55, "paa"],
  ["audit seo wordpress", 320, 33, "i", 1.6, 0.38, "paa,vid"],
  ["audit seo technique", 880, 52, "i", 3.4, 0.5, "fs,paa,ai"],
  ["audit seo prix", 480, 44, "c", 4.1, 0.66, "paa"],
  ["audit seo concurrent", 140, 36, "i", 2.2, 0.4, ""],
  ["audit seo e-commerce", 30, 31, "c", 2.8, 0.42, ""],
  ["audit seo gratuit en ligne sans inscription", 10, 12, "t", null, null, ""],
  ["audit seo ia", null, null, null, null, null, ""],
  ["logiciel audit seo", 210, 57, "c", 5.2, 0.72, "ai"],
  ["outil audit seo", 720, 55, "c", 4.6, 0.7, "paa,ai"],
  ["checklist audit seo", 260, 22, "i", 1.1, 0.3, "fs,img"],
  ["modèle audit seo", 170, 19, "i", null, null, "img,fs"],
  // Agences et prestataires
  ["agence seo", 12100, 78, "c", 8.4, 0.88, "loc,ai"],
  ["agence seo paris", 4400, 83, "c", 12.6, 0.92, "loc"],
  ["agence seo lyon", 1300, 74, "c", 9.8, 0.9, "loc"],
  ["agence seo marseille", 720, 66, "c", 8.1, 0.85, "loc"],
  ["agence seo bordeaux", 480, 62, "c", 7.4, 0.82, "loc"],
  ["agence seo toulouse", 50, 58, "c", 6.8, 0.8, "loc"],
  ["agence seo pas cher", 390, 59, "t", 6.2, 0.8, "loc"],
  ["agence seo maroc", 590, 49, "c", 3.1, 0.6, "loc"],
  ["agence seo abidjan", 90, 24, "c", 1.9, 0.35, "loc"],
  ["meilleure agence seo", 1000, 71, "c", 9.9, 0.87, "ai,paa"],
  ["freelance seo", 2900, 53, "c", 4.8, 0.6, "paa,vid"],
  ["consultant seo", 3600, 64, "c", 7.9, 0.78, "paa"],
  ["tarif agence seo", 320, 40, "c", 5.5, 0.64, "paa"],
  // Référencement naturel
  ["référencement naturel", 18100, 86, "i", 5.2, 0.8, "ai,fs,paa,kg"],
  ["référencement naturel définition", 1000, 31, "i", 0.9, 0.2, "fs,kg"],
  ["référencement naturel et payant", 390, 27, "i", 1.2, 0.3, "fs"],
  ["référencement naturel site web", 1300, 61, "i", 3.7, 0.55, "paa"],
  ["référencement naturel prix", 590, 46, "c", 4.4, 0.6, "paa"],
  ["formation référencement naturel", 1600, 58, "c", 6.1, 0.7, "ai,vid"],
  ["référencement naturel wordpress", 480, 35, "i", 2.0, 0.45, "vid"],
  ["référencement naturel e-commerce", 390, 51, "i", 3.9, 0.58, "paa"],
  ["référencement naturel local", 880, 47, "i", 3.3, 0.55, "loc,paa"],
  // Longue traîne et recherche de mots-clés
  ["mots clés longue traîne", 1900, 29, "i", 1.4, 0.25, "fs,paa,ai"],
  ["longue traîne définition", 480, 14, "i", 0.8, 0.15, "fs,kg"],
  ["exemple mots clés longue traîne", 210, 9, "i", null, null, "fs,img"],
  ["outil mots clés longue traîne", 90, 32, "c", 2.6, 0.4, ""],
  ["recherche de mots clés", 5400, 62, "i", 2.8, 0.5, "ai,paa"],
  ["outil recherche mots clés", 3300, 68, "c", 4.9, 0.7, "ai,paa,vid"],
  ["outil recherche mots clés gratuit", 2900, 60, "c", 2.4, 0.55, "paa,ai"],
  ["recherche mots clés google", 1300, 66, "i", 2.1, 0.5, "ai"],
  ["mot clé", 14800, 82, "i", 1.7, 0.35, "fs,kg"],
  ["intention de recherche", 2400, 35, "i", 1.3, 0.2, "fs,paa"],
  // Outils
  ["google keyword planner", 14800, 72, "n", 1.9, 0.4, "kg,vid"],
  ["semrush", 40000, 91, "n", 6.3, 0.5, "kg"],
  ["semrush connexion", 5400, 5, "n", null, null, ""],
  ["ahrefs prix", 1600, 38, "c", 3.7, 0.45, "paa"],
  ["google search console", 33100, 88, "n", 1.1, 0.2, "kg,vid"],
  ["search console connexion", 2400, 12, "n", null, 0.05, ""],
  ["ubersuggest gratuit", 1900, 34, "n", 1.2, 0.3, "paa"],
  ["yoast seo", 14800, 85, "n", 0.9, 0.2, "kg,vid"],
  ["rank math", 5400, 64, "n", 1.0, 0.25, "kg"],
  ["plugin seo wordpress", 2900, 71, "c", 3.4, 0.5, "ai,paa"],
  ["pagespeed insights", 14800, 79, "n", 0.6, 0.15, "kg"],
  // Techniques et contenus
  ["backlink", 4400, 57, "i", 2.3, 0.4, "ai,fs,paa"],
  ["acheter des backlinks", 720, 58, "t", 5.9, 0.75, "paa"],
  ["netlinking", 3600, 69, "i", 4.2, 0.6, "ai,paa"],
  ["netlinking prix", 210, 45, "c", 5.1, 0.7, ""],
  ["balise title", 5400, 55, "i", 0.9, 0.2, "fs,paa"],
  ["balise title seo", 1000, 44, "i", 1.0, 0.25, "fs"],
  ["meta description", 8100, 74, "i", 1.1, 0.3, "fs,paa,ai"],
  ["maillage interne", 6600, 52, "i", 2.0, 0.35, "fs,paa"],
  ["maillage interne seo", 2400, 46, "i", 2.2, 0.35, "fs"],
  ["sitemap xml", 9900, 63, "i", 0.5, 0.1, "fs,paa"],
  ["robots txt", 14800, 76, "i", 0.4, 0.1, "fs,kg"],
  ["core web vitals", 4400, 68, "i", 1.5, 0.3, "ai,paa,vid"],
  ["vitesse de chargement site", 1600, 48, "i", 1.8, 0.35, "paa"],
  ["contenu dupliqué", 1900, 33, "i", 0.8, 0.2, "fs,paa"],
  ["cannibalisation seo", 1300, 37, "i", 1.6, 0.25, "fs"],
  ["taux de rebond", 5400, 41, "i", 0.7, 0.15, "fs,kg"],
  ["rédaction web seo", 2400, 56, "c", 3.6, 0.55, "paa,ai"],
  ["rédacteur seo freelance", 590, 41, "c", 4.0, 0.6, "paa"],
  ["rédaction article seo", 880, 50, "c", 3.1, 0.5, "paa,vid"],
  ["stratégie seo", 2400, 60, "i", 3.9, 0.6, "ai,paa"],
  ["suivi positionnement google", 1300, 56, "c", 4.3, 0.65, "paa"],
  ["suivi de positions seo", 390, 33, "c", 3.2, 0.5, ""],
  // Spécialités
  ["seo local", 3600, 59, "i", 4.5, 0.6, "loc,ai,paa"],
  ["fiche google my business", 6600, 70, "n", 1.4, 0.3, "kg,vid"],
  ["seo e-commerce", 1300, 54, "i", 4.0, 0.55, "paa,ai"],
  ["seo shopify", 880, 47, "i", 3.0, 0.45, "vid"],
  ["seo wordpress", 4400, 62, "i", 2.7, 0.45, "ai,paa,vid"],
  ["seo youtube", 1600, 28, "i", 1.5, 0.3, "vid,paa"],
  ["seo images", 590, 23, "i", 1.0, 0.2, "img,fs"],
  ["seo mobile", 320, 30, "i", 1.4, 0.25, ""],
  ["seo international", 480, 44, "i", 3.5, 0.5, "paa"],
  ["seo technique", 2900, 58, "i", 3.8, 0.55, "ai,paa"],
  ["seo on page", 1600, 43, "i", 2.6, 0.4, "fs,paa"],
  ["seo off page", 1300, 40, "i", 2.5, 0.4, "fs"],
  ["seo gratuit", 1000, 35, "c", 1.9, 0.4, "paa"],
  ["seo vs sea", 880, 31, "i", 1.7, 0.3, "fs"],
  // Questions
  ["comment faire un audit seo", 1000, 25, "i", 1.3, 0.25, "paa,vid,fs"],
  ["comment faire un audit seo gratuit", 170, 17, "i", 1.0, 0.2, "paa"],
  ["pourquoi faire un audit seo", 110, 11, "i", 1.2, 0.2, "fs"],
  ["combien coûte un audit seo", 320, 21, "c", 3.0, 0.4, "paa,fs"],
  ["quel est le meilleur outil seo", 260, 49, "c", 3.5, 0.5, "paa,ai"],
  ["quelle agence seo choisir", 140, 43, "c", 5.0, 0.6, "paa"],
  ["comment choisir une agence seo", 210, 36, "c", 4.4, 0.55, "paa,fs"],
  ["comment améliorer son référencement naturel", 1300, 37, "i", 1.8, 0.3, "ai,fs,paa"],
  ["comment fonctionne le référencement naturel", 390, 24, "i", 1.1, 0.2, "fs,paa"],
  ["pourquoi le référencement naturel est important", 90, 16, "i", 0.9, 0.15, "fs"],
  ["comment trouver des mots clés", 2900, 39, "i", 1.5, 0.3, "ai,paa,vid"],
  ["comment trouver des mots clés longue traîne", 140, 18, "i", 1.0, 0.2, "paa,vid"],
  ["quels mots clés pour mon site", 70, 20, "i", null, null, "paa"],
  ["comment rédiger un article seo", 1900, 45, "i", 2.0, 0.35, "ai,fs,paa"],
  ["comment optimiser une page web pour le seo", 480, 52, "i", 2.4, 0.4, "fs,paa"],
];

function ideaFromRow(row: IdeaRow): KeywordIdea {
  const [keyword, volume, difficulty, intent, cpc, competition, features] = row;
  const idea: KeywordIdea = {
    keyword,
    volume,
    difficulty,
    difficultyLevel: difficultyLevel(difficulty),
    intent: intent ? INTENT_BY_CODE[intent] : null,
    cpc,
    competition,
    wordCount: keywordWordCount(keyword),
    serpFeatures: features ? features.split(",").map((code) => FEATURE_BY_CODE[code]).filter((f): f is SerpFeature => f !== undefined) : [],
  };
  if (volume !== null && volume >= 1000) idea.trend = trendFor(keyword, volume);
  return idea;
}

/** Idées de mots-clés de démonstration, du référencement. Volumes de 10 à 40 000, difficulté de 0 à 100, quatre intentions. */
export const DEMO_IDEAS: readonly KeywordIdea[] = IDEA_ROWS.map(ideaFromRow);

function ideaFromMetrics(keyword: string): KeywordIdea {
  const m = metricsFor(keyword);
  const idea: KeywordIdea = {
    keyword,
    volume: m.volume,
    difficulty: m.difficulty,
    difficultyLevel: difficultyLevel(m.difficulty),
    intent: m.intent,
    cpc: m.cpc,
    competition: m.competition,
    wordCount: keywordWordCount(keyword),
    serpFeatures: m.serpFeatures,
  };
  if (m.volume !== null && m.volume >= 1000) idea.trend = trendFor(keyword, m.volume);
  return idea;
}

// ─────────────────────────────────────────────────────────────
// Recherche d'idées par mode
// ─────────────────────────────────────────────────────────────

const QUESTION_STARTS = ["comment", "pourquoi", "quand", "quel", "quelle", "quels", "quelles", "qui", "que", "quoi", "où", "combien", "est-ce que"];
const COMPLETION_SUFFIXES = ["prix", "avis", "gratuit", "définition", "exemple", "outil", "logiciel", "pas cher", "pour débutant", "formation", "guide complet", "comparatif", "tarif", "en ligne", "2026", "entreprise"];
const VARIANT_PREFIXES = ["meilleur", "comparatif", "guide"];
const GENERATED_QUESTIONS = [
  (s: string) => `comment choisir ${s}`,
  (s: string) => `pourquoi utiliser ${s}`,
  (s: string) => `quel est le prix de ${s}`,
  (s: string) => `combien coûte ${s}`,
  (s: string) => `quelle est la meilleure solution pour ${s}`,
  (s: string) => `comment fonctionne ${s}`,
  (s: string) => `quels sont les avantages de ${s}`,
  (s: string) => `comment améliorer ${s}`,
];

function isQuestion(keyword: string): boolean {
  const first = keyword.toLowerCase().split(/\s+/)[0] ?? "";
  return QUESTION_STARTS.includes(first);
}

function containsAllWords(keyword: string, seedStems: readonly string[]): boolean {
  const own = new Set(stems(keyword));
  return seedStems.every((s) => own.has(s));
}

function containsAnyWord(keyword: string, seedStems: readonly string[]): boolean {
  const own = new Set(stems(keyword));
  return seedStems.some((s) => own.has(s));
}

function containsPhrase(keyword: string, seedStems: readonly string[]): boolean {
  return ` ${stems(keyword).join(" ")} `.includes(` ${seedStems.join(" ")} `);
}

function startsWithPhrase(keyword: string, seedStems: readonly string[]): boolean {
  return ` ${stems(keyword).join(" ")} `.startsWith(` ${seedStems.join(" ")} `);
}

function byVolumeDesc(a: KeywordIdea, b: KeywordIdea): number {
  return (b.volume ?? -1) - (a.volume ?? -1) || (a.keyword < b.keyword ? -1 : a.keyword > b.keyword ? 1 : 0);
}

/**
 * Idées de démonstration pour un mode et un mot de départ.
 * Les idées connues sont filtrées selon le mode ; si elles sont trop peu nombreuses, des idées calculées à partir
 * du mot de départ les complètent (sauf pour « Exacte », qui ne renvoie que le mot saisi).
 */
export function demoIdeasFor(mode: IdeaMode, seed: string): KeywordIdea[] {
  const query = normalizeKeyword(seed);
  const seedStems = stems(query);
  if (seedStems.length === 0) return [];
  const known = DEMO_IDEAS;
  const picked = new Map<string, KeywordIdea>();
  const add = (idea: KeywordIdea) => {
    if (!picked.has(idea.keyword)) picked.set(idea.keyword, idea);
  };

  switch (mode) {
    case "exact": {
      const same = known.find((i) => fold(i.keyword) === fold(query));
      add(same ?? ideaFromMetrics(query));
      break;
    }
    case "broad":
      known.filter((i) => containsAllWords(i.keyword, seedStems)).forEach(add);
      if (picked.size < MIN_KNOWN_IDEAS) {
        for (const suffix of COMPLETION_SUFFIXES) add(ideaFromMetrics(`${query} ${suffix}`));
        for (const prefix of VARIANT_PREFIXES) add(ideaFromMetrics(`${prefix} ${query}`));
      }
      break;
    case "phrase":
      known.filter((i) => containsPhrase(i.keyword, seedStems)).forEach(add);
      if (picked.size < MIN_KNOWN_IDEAS) {
        for (const suffix of COMPLETION_SUFFIXES) add(ideaFromMetrics(`${query} ${suffix}`));
        for (const prefix of VARIANT_PREFIXES) add(ideaFromMetrics(`${prefix} ${query}`));
      }
      break;
    case "related":
      // Termes proches : tout ce qui ne contient aucun des mots saisis.
      known.filter((i) => !containsAnyWord(i.keyword, seedStems)).forEach(add);
      break;
    case "suggestions":
      known.filter((i) => startsWithPhrase(i.keyword, seedStems) && !isQuestion(i.keyword)).forEach(add);
      if (picked.size < MIN_KNOWN_IDEAS) for (const suffix of COMPLETION_SUFFIXES) add(ideaFromMetrics(`${query} ${suffix}`));
      break;
    case "questions":
      known.filter((i) => isQuestion(i.keyword) && containsAnyWord(i.keyword, seedStems)).forEach(add);
      if (picked.size < MIN_KNOWN_IDEAS) for (const make of GENERATED_QUESTIONS) add(ideaFromMetrics(make(query)));
      break;
  }
  return [...picked.values()].sort(byVolumeDesc).map((i) => structuredClone(i));
}

// ─────────────────────────────────────────────────────────────
// Fiches de démonstration
// ─────────────────────────────────────────────────────────────

function overview(query: string, o: Omit<KeywordOverview, "query" | "locationCode" | "languageCode" | "difficultyLevel" | "collectedAt">): KeywordOverview {
  return { query, locationCode: 2250, languageCode: "fr", difficultyLevel: difficultyLevel(o.difficulty), collectedAt: DEMO_COLLECTED_AT, ...o };
}

/** Fiches détaillées de démonstration (France, français). */
export const DEMO_OVERVIEWS: readonly KeywordOverview[] = [
  overview("audit seo", {
    volume: 6600,
    globalVolume: 9900,
    trend: [5400, 5700, 6100, 6600, 7200, 6900, 5600, 5200, 7000, 7600, 7300, 6600],
    difficulty: 48,
    intent: "commercial",
    cpc: 3.2,
    competition: 0.62,
    serpFeatures: ["featured_snippet", "people_also_ask", "ai_overview"],
    trafficPotential: 5400,
    parentTopic: "audit seo",
  }),
  // Deux mois de la tendance sont inconnus.
  overview("agence seo", {
    volume: 12100,
    globalVolume: 14800,
    trend: [10900, null, 11800, 12300, 13100, 12600, 10200, null, 12800, 13400, 13000, 11700],
    difficulty: 78,
    intent: "commercial",
    cpc: 8.4,
    competition: 0.88,
    serpFeatures: ["local_pack", "ai_overview"],
    trafficPotential: 9100,
    parentTopic: "agence seo",
  }),
  // Aucun potentiel de trafic connu.
  overview("référencement naturel", {
    volume: 18100,
    globalVolume: 22200,
    trend: [16800, 17200, 18400, 18900, 19700, 18300, 15600, 14900, 18800, 20100, 19600, 17900],
    difficulty: 86,
    intent: "informational",
    cpc: 5.2,
    competition: 0.8,
    serpFeatures: ["ai_overview", "featured_snippet", "people_also_ask", "knowledge_graph"],
    trafficPotential: null,
    parentTopic: "référencement",
  }),
  overview("mots clés longue traîne", {
    volume: 1900,
    globalVolume: 2900,
    trend: [1600, 1700, 1900, 2000, 2200, 2000, 1600, 1500, 2000, 2200, 2100, 1900],
    difficulty: 29,
    intent: "informational",
    cpc: 1.4,
    competition: 0.25,
    serpFeatures: ["featured_snippet", "people_also_ask", "ai_overview"],
    trafficPotential: 1500,
    parentTopic: "mots clés",
  }),
];

/** Fiche d'un mot-clé : celle de démonstration si elle existe, sinon des chiffres calculés (certains inconnus). */
export function demoOverviewFor(params: KeywordSearchParams): KeywordOverview {
  const query = normalizeKeyword(params.query);
  const known = DEMO_OVERVIEWS.find((o) => fold(o.query) === fold(query));
  const base = known ? structuredClone(known) : buildOverview(query);
  return { ...base, query, locationCode: params.locationCode, languageCode: params.languageCode };
}

function buildOverview(query: string): KeywordOverview {
  const m = metricsFor(query);
  const rand = randomFor(`fiche|${query}`);
  return {
    query,
    locationCode: 2250,
    languageCode: "fr",
    volume: m.volume,
    globalVolume: m.volume === null ? null : Math.round((m.volume * (1.1 + rand() * 0.6)) / 10) * 10,
    trend: trendFor(query, m.volume),
    difficulty: m.difficulty,
    difficultyLevel: difficultyLevel(m.difficulty),
    intent: m.intent,
    cpc: m.cpc,
    competition: m.competition,
    serpFeatures: m.serpFeatures,
    trafficPotential: m.volume === null || rand() < 0.2 ? null : Math.round((m.volume * (0.5 + rand() * 0.4)) / 10) * 10,
    parentTopic: rand() < 0.5 ? null : (stems(query)[0] ?? null),
    collectedAt: DEMO_COLLECTED_AT,
  };
}

// ─────────────────────────────────────────────────────────────
// Dix premiers résultats
// ─────────────────────────────────────────────────────────────

function serpRow(
  position: number,
  domain: string,
  path: string,
  title: string | null,
  estimatedTraffic: number | null,
  keywordsCount: number | null,
): SerpOverviewRow {
  return { position, url: `https://${domain}/${path}`, domain, title, estimatedTraffic, keywordsCount };
}

/** Les dix premiers résultats de démonstration pour « audit seo » (domaines fictifs en « .example »). */
export const DEMO_SERP: readonly SerpOverviewRow[] = [
  serpRow(1, "www.seo-pratique.example", "audit-seo", "Audit SEO : la méthode complète en 12 étapes", 5400, 1840),
  serpRow(2, "agence-lumen.example", "audit-seo-gratuit", "Audit SEO gratuit de votre site web", 3900, 1210),
  serpRow(3, "guide-referencement.example", "comment-faire-un-audit-seo", "Comment faire un audit SEO de A à Z", 2700, 960),
  serpRow(4, "outilseo.example", "audit", "Outil d'audit SEO en ligne", 2100, null),
  serpRow(5, "webmarketing-academie.example", "checklist-audit-seo", "Checklist d'audit SEO (modèle à télécharger)", 1500, 640),
  serpRow(6, "blog-trafic.example", "audit-seo-technique", "Audit SEO technique : les points à vérifier", null, 410),
  serpRow(7, "studio-nord.example", "tarifs-audit-seo", "Audit SEO : tarifs et déroulé d'une mission", 820, 290),
  serpRow(8, "wiki-numerique.example", "audit-de-referencement", "Audit de référencement", 640, null),
  serpRow(9, "conseil-digital.example", "pme/audit-seo", "Audit SEO pour PME : par où commencer ?", null, null),
  serpRow(10, "forum-seo.example", "discussion/retour-audit-seo", "Retour d'expérience sur un audit SEO", 180, 75),
];

const SERP_TITLE_TEMPLATES: readonly ((kw: string) => string)[] = [
  (kw) => `${capitalize(kw)} : le guide complet`,
  (kw) => `${capitalize(kw)} gratuit : comparatif`,
  (kw) => `Tout savoir sur ${kw}`,
  (kw) => `${capitalize(kw)} en ligne`,
  (kw) => `${capitalize(kw)} : exemples et modèles`,
  (kw) => `${capitalize(kw)} : les points à vérifier`,
  (kw) => `${capitalize(kw)} : tarifs et avis`,
  (kw) => capitalize(kw),
  (kw) => `${capitalize(kw)} pour les petites entreprises`,
  (kw) => `Discussion : ${kw}`,
];

/** Aperçu des dix premiers résultats : celui de démonstration pour « audit seo », sinon dérivé du mot-clé. */
export function demoSerpFor(params: KeywordSearchParams): KeywordSerpOverview {
  const query = normalizeKeyword(params.query);
  const head = { query, locationCode: params.locationCode, languageCode: params.languageCode, collectedAt: DEMO_COLLECTED_AT };
  if (fold(query) === "audit seo") return { ...head, rows: DEMO_SERP.map((r) => ({ ...r })) };
  const rand = randomFor(`serp|${query}`);
  const slug = slugify(query);
  const unknownExtra = Math.floor(rand() * DEMO_SERP.length);
  const rows = DEMO_SERP.map((base, index): SerpOverviewRow => {
    const template = SERP_TITLE_TEMPLATES[index] ?? SERP_TITLE_TEMPLATES[0];
    const factor = 0.4 + rand() * 1.2;
    const traffic = base.estimatedTraffic === null || index === unknownExtra ? null : Math.round((base.estimatedTraffic * factor) / 10) * 10;
    const keywords = base.keywordsCount === null ? null : Math.round(base.keywordsCount * factor);
    return {
      position: base.position,
      url: `https://${base.domain ?? "exemple.example"}/${slug}`,
      domain: base.domain,
      title: template ? template(query) : null,
      estimatedTraffic: traffic,
      keywordsCount: keywords,
    };
  });
  return { ...head, rows };
}

// ─────────────────────────────────────────────────────────────
// Stratégie de contenu
// ─────────────────────────────────────────────────────────────

function strategyKeyword(keyword: string, volume: number | null, difficulty: number | null) {
  return { keyword, volume, difficulty };
}

const AUDIT_KEYWORDS = [
  strategyKeyword("audit seo", 6600, 48),
  strategyKeyword("audit seo gratuit", 2400, 38),
  strategyKeyword("audit seo technique", 880, 52),
  strategyKeyword("checklist audit seo", 260, 22),
  strategyKeyword("modèle audit seo", 170, 19),
  strategyKeyword("audit seo prix", 480, 44),
];
const AGENCY_KEYWORDS = [
  strategyKeyword("agence seo", 12100, 78),
  strategyKeyword("agence seo paris", 4400, 83),
  strategyKeyword("agence seo lyon", 1300, 74),
  strategyKeyword("tarif agence seo", 320, 40),
  strategyKeyword("comment choisir une agence seo", 210, 36),
];
const NATURAL_KEYWORDS = [
  strategyKeyword("référencement naturel", 18100, 86),
  strategyKeyword("référencement naturel définition", 1000, 31),
  strategyKeyword("référencement naturel et payant", 390, 27),
  strategyKeyword("formation référencement naturel", 1600, 58),
  strategyKeyword("comment améliorer son référencement naturel", 1300, 37),
  strategyKeyword("référencement naturel local", 880, 47),
];
const LONG_TAIL_KEYWORDS = [
  strategyKeyword("mots clés longue traîne", 1900, 29),
  strategyKeyword("longue traîne définition", 480, 14),
  strategyKeyword("exemple mots clés longue traîne", 210, 9),
  strategyKeyword("comment trouver des mots clés longue traîne", 140, 18),
  strategyKeyword("outil mots clés longue traîne", 90, 32),
];

/** Stratégie de contenu de démonstration (format 2) : quatre sujets avec pilier et sous-pages, trois mots-clés à part, deux écartés. */
export const DEMO_STRATEGY: ContentStrategyResult = {
  seeds: ["audit seo", "agence seo", "référencement naturel", "mots clés longue traîne"],
  topics: [
    {
      id: "topic-audit-seo",
      label: "Audit SEO",
      keywords: AUDIT_KEYWORDS,
      pillar: { ...AUDIT_KEYWORDS[0]!, sharedUrls: ["https://www.seo-pratique.example/audit-seo", "https://agence-lumen.example/audit-seo-gratuit"] },
      subpages: AUDIT_KEYWORDS.slice(1),
    },
    {
      id: "topic-agence-seo",
      label: "Agence SEO",
      keywords: AGENCY_KEYWORDS,
      pillar: { ...AGENCY_KEYWORDS[0]!, sharedUrls: ["https://studio-nord.example/agence-seo"] },
      subpages: AGENCY_KEYWORDS.slice(1),
    },
    {
      id: "topic-referencement-naturel",
      label: "Référencement naturel",
      keywords: NATURAL_KEYWORDS,
      pillar: {
        ...NATURAL_KEYWORDS[0]!,
        sharedUrls: ["https://wiki-numerique.example/referencement-naturel", "https://guide-referencement.example/referencement-naturel", "https://webmarketing-academie.example/seo"],
      },
      subpages: NATURAL_KEYWORDS.slice(1),
    },
    {
      id: "topic-longue-traine",
      label: "Mots-clés de longue traîne",
      keywords: LONG_TAIL_KEYWORDS,
      pillar: { ...LONG_TAIL_KEYWORDS[0]!, sharedUrls: [] },
      subpages: LONG_TAIL_KEYWORDS.slice(1),
    },
  ],
  unassigned: [strategyKeyword("seo youtube", 1600, 28), strategyKeyword("rank math", 5400, 64), strategyKeyword("taux de rebond", 5400, 41)],
  similarity: 3,
  generatedAt: "2026-10-08T09:10:00.000Z",
  version: 2,
  pillarMinKeywords: 3,
  discarded: [
    { ...strategyKeyword("agence de voyage", 22200, 61), reason: "Un seul mot en commun avec « agence seo » (« agence ») : « voyage » oriente vers un autre sujet." },
    { ...strategyKeyword("audit énergétique", 9900, 35), reason: "Un seul mot en commun avec « audit seo » (« audit ») : « énergétique » oriente vers un autre sujet." },
  ],
};

// ─────────────────────────────────────────────────────────────
// Listes enregistrées
// ─────────────────────────────────────────────────────────────

const DEMO_LIST_DATE = "2026-10-05T10:00:00.000Z";

function demoItem(listIndex: number, itemIndex: number, keyword: string, tags: string[], note: string | null): KeywordListItemDto {
  const data = demoOverviewFor({ query: keyword, locationCode: 2250, languageCode: "fr" });
  return {
    id: `demo-item-${listIndex}-${itemIndex}`,
    listId: `demo-list-${listIndex}`,
    keyword,
    locationCode: 2250,
    locationLabel: "France",
    languageCode: "fr",
    data,
    dataAt: data.collectedAt,
    tags,
    note,
    createdAt: DEMO_LIST_DATE,
    updatedAt: DEMO_LIST_DATE,
  };
}

function demoList(index: number, name: string, tags: string[], items: KeywordListItemDto[]): KeywordListDetail {
  const list: KeywordListDto = {
    id: `demo-list-${index}`,
    name,
    tags,
    itemCount: items.length,
    updatedAt: DEMO_LIST_DATE,
    siteId: null,
    createdAt: DEMO_LIST_DATE,
  };
  return { list, items };
}

/** Deux listes de démonstration, avec leurs mots-clés et leurs étiquettes. */
export const DEMO_LISTS: readonly KeywordListDetail[] = [
  demoList(1, "Audit et diagnostic", ["priorité", "services"], [
    demoItem(1, 1, "audit seo", ["priorité", "page pilier"], "À traiter en premier."),
    demoItem(1, 2, "audit seo gratuit", ["page pilier"], null),
    demoItem(1, 3, "checklist audit seo", ["contenu"], "Idée de ressource à télécharger."),
    demoItem(1, 4, "audit seo technique", [], null),
  ]),
  demoList(2, "Idées de blog", ["blog"], [
    demoItem(2, 1, "mots clés longue traîne", ["blog", "débutant"], null),
    demoItem(2, 2, "comment trouver des mots clés", ["blog"], "Article tutoriel."),
    demoItem(2, 3, "maillage interne", ["blog", "technique"], null),
  ]),
];

// ─────────────────────────────────────────────────────────────
// Accès de démonstration
// ─────────────────────────────────────────────────────────────

export interface DemoKeywordsApiOptions {
  /** Durée simulée de chaque appel, en millisecondes (350 par défaut ; 0 dans les tests). */
  latencyMs?: number;
  /** Identifiant du site, pour les liens renvoyés par les envois (« demo » par défaut). */
  siteId?: string;
  /** Horloge, pour les dates du cache et la durée des stratégies (la date réelle par défaut). */
  now?: () => Date;
}

function delay(ms: number): Promise<void> {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

const SERVICE_ERROR_MESSAGE = "Le service de données de mots-clés est momentanément indisponible. Réessayez dans quelques instants.";

function isKeyword(value: string, expected: string): boolean {
  return normalizeKeyword(value) === expected;
}

function limitOf(query: IdeasQuery): number {
  return typeof query.limit === "number" && query.limit > 0 ? Math.floor(query.limit) : 700;
}

interface ExportRow {
  keyword: string;
  volume: number | null;
  globalVolume: number | null;
  difficulty: number | null;
  intent: KeywordIntent | null;
  cpc: number | null;
  competition: number | null;
  wordCount: number;
  serpFeatures: readonly SerpFeature[];
  trafficPotential: number | null;
  parentTopic: string | null;
  locationCode: number;
  languageCode: string;
  tags: readonly string[];
  note: string | null;
  collectedAt: string;
}

const EXPORT_ACCESSORS: Record<KeywordExportColumn, (row: ExportRow) => CellValue> = {
  keyword: (r) => r.keyword,
  volume: (r) => r.volume,
  globalVolume: (r) => r.globalVolume,
  difficulty: (r) => r.difficulty,
  difficultyLevel: (r) => (r.difficulty === null ? null : difficultyLabel(difficultyLevel(r.difficulty))),
  intent: (r) => (r.intent ? KEYWORD_INTENT_LABELS[r.intent] : null),
  cpc: (r) => r.cpc,
  competition: (r) => r.competition,
  wordCount: (r) => r.wordCount,
  serpFeatures: (r) => (r.serpFeatures.length > 0 ? r.serpFeatures.map((f) => SERP_FEATURE_LABELS[f]).join(", ") : null),
  trafficPotential: (r) => r.trafficPotential,
  parentTopic: (r) => r.parentTopic,
  locationCode: (r) => r.locationCode,
  languageCode: (r) => r.languageCode,
  tags: (r) => (r.tags.length > 0 ? r.tags.join(", ") : null),
  note: (r) => r.note,
  collectedAt: (r) => r.collectedAt,
};

function rowFromIdea(idea: KeywordIdea, locationCode: number, languageCode: string): ExportRow {
  return {
    keyword: idea.keyword,
    volume: idea.volume,
    globalVolume: null,
    difficulty: idea.difficulty,
    intent: idea.intent,
    cpc: idea.cpc,
    competition: idea.competition,
    wordCount: idea.wordCount,
    serpFeatures: idea.serpFeatures,
    trafficPotential: null,
    parentTopic: idea.parentTopic ?? null,
    locationCode,
    languageCode,
    tags: [],
    note: null,
    collectedAt: DEMO_COLLECTED_AT,
  };
}

function rowFromItem(item: KeywordListItemDto): ExportRow {
  const d = item.data;
  return {
    keyword: item.keyword,
    volume: d?.volume ?? null,
    globalVolume: d?.globalVolume ?? null,
    difficulty: d?.difficulty ?? null,
    intent: d?.intent ?? null,
    cpc: d?.cpc ?? null,
    competition: d?.competition ?? null,
    wordCount: keywordWordCount(item.keyword),
    serpFeatures: d?.serpFeatures ?? [],
    trafficPotential: d?.trafficPotential ?? null,
    parentTopic: d?.parentTopic ?? null,
    locationCode: item.locationCode,
    languageCode: item.languageCode,
    tags: item.tags,
    note: item.note,
    collectedAt: item.dataAt ?? DEMO_COLLECTED_AT,
  };
}

export function createDemoKeywordsApi(options: DemoKeywordsApiOptions = {}): KeywordsApi {
  const latencyMs = options.latencyMs ?? 350;
  const siteId = options.siteId ?? "demo";
  const now = options.now ?? (() => new Date());

  // Cache simulé des recherches (30 jours) : clé de recherche → date de la copie.
  const cache = new Map<string, string>();
  // Envois déjà effectués (destination + mot-clé + lieu + langue).
  const handoffs = new Set<string>();

  // Listes : copie profonde des listes de démonstration, propre à cette instance.
  const lists = new Map<string, KeywordListDetail>(DEMO_LISTS.map((d) => [d.list.id, structuredClone(d)]));
  let nextListNumber = DEMO_LISTS.length + 1;
  let nextItemNumber = 1;

  // Stratégie en cours ou terminée.
  let strategy: { dto: ContentStrategyDto; polls: number; startedAtMs: number } | null = null;
  let nextStrategyNumber = 1;

  const spentFor = (capped: boolean) => (capped ? DEMO_SPENT_AT_CAP_USD : DEMO_SPENT_USD);

  function makeQuote(estimate: CostEstimate, cacheKey: string | null, capped: boolean): KeywordQuote {
    const spentUsd = spentFor(capped);
    const cachedAt = cacheKey ? (cache.get(cacheKey) ?? null) : null;
    return {
      estimate: { usd: estimate.usd, parts: estimate.calls.map((line) => ({ label: LABS_CALLS.find((c) => c.id === line.id)?.purpose ?? line.id, usd: line.usd })) },
      fromCache: cachedAt !== null,
      cachedAt,
      spentUsd,
      capUsd: DEMO_CAP_USD,
      exceedsCap: capped || wouldExceedCap({ spentUsd, estimateUsd: estimate.usd, capUsd: DEMO_CAP_USD }),
    };
  }

  function failIfUnavailable(keywords: readonly string[]): void {
    if (keywords.some((k) => isKeyword(k, DEMO_ERROR_KEYWORD))) throw new ApiError(503, SERVICE_ERROR_MESSAGE);
  }

  function failIfCapped(keywords: readonly string[], estimate: CostEstimate): void {
    if (keywords.some((k) => isKeyword(k, DEMO_CAP_KEYWORD))) {
      throw new ApiError(402, capReachedMessage({ spentUsd: DEMO_SPENT_AT_CAP_USD, estimateUsd: estimate.usd, capUsd: DEMO_CAP_USD }));
    }
  }

  const isCapped = (keywords: readonly string[]) => keywords.some((k) => isKeyword(k, DEMO_CAP_KEYWORD));

  const cardKey = (p: KeywordSearchParams) => `fiche|${fold(normalizeKeyword(p.query))}|${p.locationCode}|${p.languageCode}`;
  const ideasKey = (q: IdeasQuery) => `idees|${q.mode}|${fold(normalizeKeyword(q.query))}|${q.locationCode}|${q.languageCode}|${limitOf(q)}`;

  function findList(listId: string): KeywordListDetail {
    const found = lists.get(listId);
    if (!found) throw new ApiError(404, "Liste introuvable.");
    return found;
  }

  function normalizedListName(name: string): string {
    const cleaned = name.trim().replace(/\s+/g, " ");
    if (!cleaned) throw new ApiError(400, "Indiquez le nom de la liste.");
    return cleaned;
  }

  function assertNameFree(name: string, exceptId?: string): void {
    const wanted = fold(name);
    for (const { list } of lists.values()) {
      if (list.id !== exceptId && fold(list.name) === wanted) throw new ApiError(409, "Une liste porte déjà ce nom.");
    }
  }

  function normalizedTags(tags: readonly string[] | undefined): string[] {
    return [...new Set((tags ?? []).map(normalizeTag).filter(Boolean))];
  }

  function touch(detail: KeywordListDetail): void {
    detail.list.itemCount = detail.items.length;
    detail.list.updatedAt = now().toISOString();
  }

  function summaryOf(detail: KeywordListDetail): KeywordListSummary {
    const { id, name, tags, itemCount, updatedAt } = detail.list;
    return { id, name, tags: [...tags], itemCount, updatedAt };
  }

  /** État d'une stratégie simulée : jamais reprenable, avancement non détaillé. */
  function stateOf(dto: ContentStrategyDto): StrategyState {
    return { strategy: structuredClone(dto), progress: null, resumable: dto.status === "FAILED" };
  }

  /** Fait avancer la stratégie simulée : terminée après deux lectures ou 1,5 s. */
  function refreshStrategy(countPoll: boolean): void {
    if (!strategy || strategy.dto.status !== "RUNNING") return;
    if (countPoll) strategy.polls += 1;
    const elapsed = now().getTime() - strategy.startedAtMs;
    if (strategy.polls >= STRATEGY_POLLS_TO_DONE || elapsed >= STRATEGY_DURATION_MS) {
      strategy.dto = {
        ...strategy.dto,
        status: "DONE",
        result: structuredClone(DEMO_STRATEGY),
        costUsd: estimateStrategyCost(strategy.dto.seeds.length).usd,
        completedAt: now().toISOString(),
      };
    }
  }

  function exportRows(request: KeywordExportRequest): { rows: ExportRow[]; baseName: string } {
    const source = request.source;
    if (source.type === "list") {
      const detail = findList(source.listId);
      return { rows: detail.items.map(rowFromItem), baseName: `liste-${slugify(detail.list.name)}` };
    }
    let ideas = applyKeywordFilter(demoIdeasFor(source.mode, source.seed), source.filter);
    if (source.keywords && source.keywords.length > 0) {
      const wanted = new Set(source.keywords.map((k) => fold(k)));
      ideas = ideas.filter((i) => wanted.has(fold(i.keyword)));
    }
    return {
      rows: ideas.map((i) => rowFromIdea(i, source.locationCode, source.languageCode)),
      baseName: `mots-cles-${slugify(source.seed)}`,
    };
  }

  return {
    demo: true,

    // Fiche d'un mot-clé
    async quoteCard(params) {
      await delay(latencyMs);
      failIfUnavailable([params.query]);
      return makeQuote(estimateKeywordCardCost(), cardKey(params), isCapped([params.query]));
    },
    async fetchCard(params, fetchOptions): Promise<KeywordCardData> {
      await delay(latencyMs);
      failIfUnavailable([params.query]);
      const estimate = estimateKeywordCardCost();
      failIfCapped([params.query], estimate);
      const key = cardKey(params);
      const fromCache = cache.has(key) && !fetchOptions?.force;
      if (!fromCache) cache.set(key, now().toISOString());
      return {
        overview: demoOverviewFor(params),
        serp: demoSerpFor(params),
        fromCache,
        actualCostUsd: fromCache ? 0 : estimate.usd,
      };
    },

    // Idées
    async quoteIdeas(query) {
      await delay(latencyMs);
      failIfUnavailable([query.query]);
      return makeQuote(estimateIdeasCost(query.mode, limitOf(query)), ideasKey(query), isCapped([query.query]));
    },
    async fetchIdeas(query, fetchOptions): Promise<IdeasFetched> {
      await delay(latencyMs);
      failIfUnavailable([query.query]);
      const estimate = estimateIdeasCost(query.mode, limitOf(query));
      failIfCapped([query.query], estimate);
      const key = ideasKey(query);
      const cachedAt = cache.get(key);
      const fromCache = cachedAt !== undefined && !fetchOptions?.force;
      const collectedAt = fromCache ? cachedAt : now().toISOString();
      if (!fromCache) cache.set(key, collectedAt);
      const all = demoIdeasFor(query.mode, query.query);
      return {
        mode: query.mode,
        seed: normalizeKeyword(query.query),
        locationCode: query.locationCode,
        languageCode: query.languageCode,
        ideas: all.slice(0, limitOf(query)),
        total: all.length,
        estimatedCostUsd: estimate.usd,
        actualCostUsd: fromCache ? 0 : estimate.usd,
        fromCache,
        collectedAt,
        limit: limitOf(query),
        clusters: null,
      };
    },
    groupIdeas(ideas: KeywordIdea[]): KeywordCluster[] {
      return groupIdeasLocal(ideas);
    },

    // Stratégie de contenu
    async quoteStrategy(request: ContentStrategyRequest) {
      await delay(latencyMs);
      failIfUnavailable(request.seeds);
      return makeQuote(estimateStrategyCost(request.seeds.length), null, isCapped(request.seeds));
    },
    async startStrategy(request: ContentStrategyRequest): Promise<StrategyState> {
      await delay(latencyMs);
      failIfUnavailable(request.seeds);
      failIfCapped(request.seeds, estimateStrategyCost(request.seeds.length));
      const created = now();
      const dto: ContentStrategyDto = {
        id: `demo-strategy-${nextStrategyNumber++}`,
        siteId,
        seeds: request.seeds.map(normalizeKeyword),
        locationCode: request.locationCode,
        languageCode: request.languageCode,
        status: "RUNNING",
        result: null,
        costUsd: 0,
        error: null,
        createdAt: created.toISOString(),
        completedAt: null,
      };
      strategy = { dto, polls: 0, startedAtMs: created.getTime() };
      return stateOf(dto);
    },
    async resumeStrategy(strategyId) {
      await delay(latencyMs);
      if (!strategy || strategy.dto.id !== strategyId) throw new ApiError(404, "Stratégie introuvable.");
      if (strategy.dto.status === "DONE") throw new ApiError(409, "Cette stratégie est déjà terminée.");
      strategy = { dto: { ...strategy.dto, status: "RUNNING", error: null }, polls: 0, startedAtMs: now().getTime() };
      return stateOf(strategy.dto);
    },
    async getStrategy(id) {
      await delay(latencyMs);
      if (!strategy || strategy.dto.id !== id) throw new ApiError(404, "Stratégie introuvable.");
      refreshStrategy(true);
      return stateOf(strategy.dto);
    },
    async latestStrategy() {
      await delay(latencyMs);
      if (!strategy) return null;
      refreshStrategy(false);
      return stateOf(strategy.dto);
    },

    // Listes
    async listLists() {
      await delay(latencyMs);
      return [...lists.values()].map(summaryOf).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : a.name.localeCompare(b.name, "fr")));
    },
    async createList(input) {
      await delay(latencyMs);
      const name = normalizedListName(input.name);
      assertNameFree(name);
      const stamp = now().toISOString();
      const list: KeywordListDto = {
        id: `demo-list-${nextListNumber++}`,
        name,
        tags: normalizedTags(input.tags),
        itemCount: 0,
        updatedAt: stamp,
        siteId,
        createdAt: stamp,
      };
      lists.set(list.id, { list, items: [] });
      return structuredClone(list);
    },
    async updateList(listId, input) {
      await delay(latencyMs);
      const detail = findList(listId);
      if (input.name !== undefined) {
        const name = normalizedListName(input.name);
        assertNameFree(name, listId);
        detail.list.name = name;
      }
      if (input.tags !== undefined) detail.list.tags = normalizedTags(input.tags);
      touch(detail);
      return structuredClone(detail.list);
    },
    async deleteList(listId) {
      await delay(latencyMs);
      findList(listId);
      lists.delete(listId);
    },
    async getList(listId): Promise<KeywordListDetail> {
      await delay(latencyMs);
      return structuredClone(findList(listId));
    },
    async addItems(listId, items: AddListItemInput[]): Promise<AddItemsResult> {
      await delay(latencyMs);
      const detail = findList(listId);
      const identity = (keyword: string, locationCode: number, languageCode: string) => `${normalizeKeyword(keyword)}|${locationCode}|${languageCode}`;
      const present = new Set(detail.items.map((i) => identity(i.keyword, i.locationCode, i.languageCode)));
      let added = 0;
      let skipped = 0;
      for (const input of items) {
        const key = identity(input.keyword, input.locationCode, input.languageCode);
        if (present.has(key)) {
          skipped += 1;
          continue;
        }
        present.add(key);
        const stamp = now().toISOString();
        detail.items.push({
          id: `demo-item-new-${nextItemNumber++}`,
          listId,
          keyword: normalizeKeyword(input.keyword),
          locationCode: input.locationCode,
          locationLabel: input.locationLabel ?? LOCATION_OPTIONS.find((l) => l.code === input.locationCode)?.label ?? null,
          languageCode: input.languageCode,
          data: input.data ?? null,
          dataAt: input.data?.collectedAt ?? null,
          tags: normalizedTags(input.tags),
          note: input.note ?? null,
          createdAt: stamp,
          updatedAt: stamp,
        });
        added += 1;
      }
      if (added > 0) touch(detail);
      return { added, skipped };
    },
    async removeItem(listId, itemId) {
      await delay(latencyMs);
      const detail = findList(listId);
      const index = detail.items.findIndex((i) => i.id === itemId);
      if (index < 0) throw new ApiError(404, "Mot-clé introuvable dans la liste.");
      detail.items.splice(index, 1);
      touch(detail);
    },
    async updateItem(listId, itemId, input) {
      await delay(latencyMs);
      const detail = findList(listId);
      const item = detail.items.find((i) => i.id === itemId);
      if (!item) throw new ApiError(404, "Mot-clé introuvable dans la liste.");
      if (input.tags !== undefined) item.tags = normalizedTags(input.tags);
      if (input.note !== undefined) item.note = input.note;
      item.updatedAt = now().toISOString();
      touch(detail);
      return structuredClone(item);
    },

    // Envois et exports
    async sendHandoff(handoff: KeywordHandoff): Promise<KeywordHandoffResult> {
      await delay(latencyMs);
      failIfUnavailable([handoff.keyword]);
      const key = `${handoff.to}|${normalizeKeyword(handoff.keyword)}|${handoff.locationCode}|${handoff.languageCode}`;
      const created = !handoffs.has(key);
      handoffs.add(key);
      const site = encodeURIComponent(siteId);
      if (handoff.to === "tracking") {
        return {
          message: created ? "Mot-clé ajouté au suivi des positions" : "Ce mot-clé est déjà dans le suivi des positions",
          href: `/seo/${site}/positions`,
          created,
        };
      }
      if (handoff.to === "supervisor_blog") {
        return {
          message: created ? "Tâche de blog ajoutée dans le Superviseur SEO" : "Une tâche de blog existe déjà dans le Superviseur pour ce mot-clé",
          href: `/seo/superviseur?site=${site}&etape=tout`,
          created,
        };
      }
      return {
        message: created ? "Document de rédaction créé pour ce mot-clé" : "Un document de rédaction existe déjà pour ce mot-clé",
        href: `/seo/${site}/redaction/${DEMO_DOCUMENT_ID}`,
        created,
      };
    },
    async exportKeywords(request): Promise<KeywordExportFile> {
      await delay(latencyMs);
      if (request.format === "xlsx") throw new ApiError(501, "L'export Excel n'est pas disponible avec les données de démonstration.");
      const wanted = new Set<KeywordExportColumn>(request.columns.length > 0 ? request.columns : DEFAULT_EXPORT_COLUMNS);
      const columns: LogicColumn<ExportRow>[] = KEYWORD_EXPORT_COLUMNS.filter((c) => wanted.has(c.id)).map((c) => ({
        key: c.id,
        header: c.label,
        accessor: EXPORT_ACCESSORS[c.id],
      }));
      const { rows, baseName } = exportRows(request);
      return { blob: csvBlob(toCsv(columns, rows)), fileName: `${baseName}.csv` };
    },
  };
}
