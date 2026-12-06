/**
 * Contrat partagé de l'assistant de rédaction (F14) : fiche du site, brief, documents, notes en direct,
 * commandes sur la sélection, titres et descriptions, optimisation d'une page existante.
 *
 * Fichier pur (types, constantes, schémas zod, petites fonctions) : aucun import serveur, il est utilisable
 * côté navigateur comme côté serveur. Les calculs (notes, génération) sont écrits ailleurs.
 *
 * Deux familles de schémas :
 * - les schémas « tolérants » (valeurs par défaut) relisent ce qui est stocké en base ou reçu d'un formulaire ;
 * - les schémas « stricts » (`*AiSchema`, `briefAiOutputSchema`) décrivent la sortie structurée du modèle :
 *   toutes les propriétés sont requises, une valeur absente s'écrit `.nullable()`, jamais `.optional()`.
 */
import { z } from "zod";
import { normalizeKeyword } from "@/lib/seo/keywords-research/types";

/* -------------------------------------------------------------------------- */
/* Constantes de coût et de limites                                            */
/* -------------------------------------------------------------------------- */

/** Nombre maximal de pages concurrentes lues pour construire un brief (top 10). */
export const MAX_BRIEF_SOURCES = 10;

/** Bornes de la longueur conseillée d'un contenu, en mots. */
export const WORD_COUNT_BOUNDS = { min: 150, max: 5000 } as const;

/** Longueur conseillée par défaut quand aucune page concurrente n'a pu être lue. */
export const DEFAULT_WORD_COUNT = { min: 600, target: 900, max: 1300 } as const;

/** Mots par intertitre (H2 ou H3) du plan, utilisés pour caler la longueur d'un brief « fragile » sur son plan. */
export const WORDS_PER_OUTLINE_ITEM = 90;

/** Taille maximale du contenu HTML d'un document (caractères). */
export const MAX_CONTENT_LENGTH = 500_000;
/** Taille maximale d'une sélection envoyée à une commande IA (caractères). */
export const MAX_SELECTION_LENGTH = 20_000;
/** Taille maximale du contexte autour de la sélection (caractères). */
export const MAX_CONTEXT_LENGTH = 8_000;
export const MAX_KEYWORD_LENGTH = 200;
export const MAX_TITLE_LENGTH = 300;
export const MAX_LABEL_LENGTH = 120;
export const MAX_INSTRUCTION_LENGTH = 1_000;
export const MAX_QUESTION_LENGTH = 1_000;

/** Bornes de la fiche du site. */
export const PROFILE_LIMITS = {
  activity: 500,
  audience: 500,
  instructions: 2000,
  avoidWords: 50,
  avoidWordLength: 60,
} as const;

/** Bornes des champs de publication d'un document (auteur, sources, slug, titre SEO, méta-description). */
export const PUBLICATION_LIMITS = {
  authorName: 120,
  authorBio: 1_000,
  sources: 30,
  sourceTitle: 300,
  slug: 200,
  seoTitle: 300,
  metaDescription: 500,
} as const;

/** Slug valide : minuscules ASCII et chiffres, mots séparés par un tiret simple, sans barre oblique. */
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Densité du mot-clé cible (en % des mots) au-delà de laquelle on avertit, puis on signale un bourrage. */
export const KEYWORD_DENSITY = { warn: 2.5, fail: 4 } as const;

/** Nombre maximal de sujets, de termes, de questions et d'éléments de plan demandés au modèle pour un brief. */
export const BRIEF_AI_LIMITS = { topics: 12, termsPerTopic: 12, questions: 10, outline: 24 } as const;

/** Nombre maximal de corrections proposées pour une page existante. */
export const MAX_PAGE_SUGGESTIONS = 20;

/* -------------------------------------------------------------------------- */
/* Fonctions de confort                                                        */
/* -------------------------------------------------------------------------- */

const ENTITIES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  hellip: "…",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  laquo: "«",
  raquo: "»",
  ndash: "–",
  mdash: "—",
  eacute: "é",
  egrave: "è",
  agrave: "à",
  ccedil: "ç",
  euro: "€",
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body: string) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return match;
      try {
        return String.fromCodePoint(code);
      } catch {
        return match;
      }
    }
    return ENTITIES[body.toLowerCase()] ?? match;
  });
}

const BLOCK_TAGS = "p|div|br|li|ul|ol|h[1-6]|tr|table|section|article|header|footer|blockquote|pre|hr|figure|figcaption";

/**
 * HTML → texte brut, sans DOM : retire scripts, styles et balises, décode les entités courantes,
 * garde un saut de ligne unique entre les blocs. Les espaces superflus sont réduits.
 */
export function htmlToText(html: string): string {
  if (!html) return "";
  const withoutHidden = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, " ");
  const withBreaks = withoutHidden.replace(new RegExp(`</?(?:${BLOCK_TAGS})\\b[^>]*>`, "gi"), "\n");
  const withoutTags = withBreaks.replace(/<[^>]*>/g, "");
  return decodeEntities(withoutTags)
    .replace(/\u00a0/g, " ")
    .replace(/[ \t\f\v\r]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

const WORD_PATTERN = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;

/** Nombre de mots d'un texte brut (« l'homme » et « peut-être » comptent pour un mot). */
export function countWords(text: string): number {
  if (!text) return 0;
  return text.match(WORD_PATTERN)?.length ?? 0;
}

/** Nombre de mots d'un contenu HTML. */
export function countWordsInHtml(html: string): number {
  return countWords(htmlToText(html));
}

/** Mot-clé comparable : implémentation unique de la recherche de mots-clés (NFC, bords retirés, espaces compressés, minuscules). */
export { normalizeKeyword };

/** Identifiant stable d'un sujet à partir de son libellé (« Prix & tarifs » devient « prix-tarifs »). */
export function topicIdFromLabel(label: string, index = 0): string {
  const slug = (label ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug || `sujet-${index + 1}`;
}

/* -------------------------------------------------------------------------- */
/* 1. Fiche du site                                                            */
/* -------------------------------------------------------------------------- */

export type ToneLevel = 1 | 2 | 3 | 4 | 5;

export interface ToneLevelInfo {
  id: ToneLevel;
  label: string;
  description: string;
}

export const TONE_LEVELS: readonly ToneLevelInfo[] = [
  { id: 1, label: "Très familier", description: "Langage parlé, tournures décontractées, tutoiement possible." },
  { id: 2, label: "Familier", description: "Ton chaleureux et direct, vocabulaire courant." },
  { id: 3, label: "Neutre", description: "Ton clair et accessible, ni relâché ni solennel." },
  { id: 4, label: "Soutenu", description: "Vocabulaire précis, phrases construites, vouvoiement." },
  { id: 5, label: "Très soutenu", description: "Registre littéraire ou institutionnel, syntaxe élaborée." },
];

export const DEFAULT_TONE: ToneLevel = 3;

export function isToneLevel(value: unknown): value is ToneLevel {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 5;
}

/** Libellé d'un niveau de ton ; un niveau inconnu retombe sur « Neutre ». */
export function toneLabel(level: number): string {
  return TONE_LEVELS.find((t) => t.id === level)?.label ?? "Neutre";
}

export interface SiteWritingProfile {
  activity: string;
  audience: string;
  tone: ToneLevel;
  avoidWords: string[];
  instructions: string;
  /** Auteur par défaut des documents du site (« seo-rivaliser ») ; absent ou vide = non renseigné. */
  authorName?: string;
  /** Biographie de l'auteur par défaut ; absente ou vide = non renseignée. */
  authorBio?: string;
}

const toneLevelSchema = z
  .number({ error: "Le ton doit être un nombre de 1 à 5." })
  .int("Le ton doit être un nombre entier de 1 à 5.")
  .min(1, "Le ton doit être compris entre 1 et 5.")
  .max(5, "Le ton doit être compris entre 1 et 5.")
  .transform((v) => v as ToneLevel);

export const siteWritingProfileSchema = z.object({
  activity: z
    .string({ error: "L'activité doit être un texte." })
    .trim()
    .max(PROFILE_LIMITS.activity, `L'activité ne peut pas dépasser ${PROFILE_LIMITS.activity} caractères.`),
  audience: z
    .string({ error: "Le public doit être un texte." })
    .trim()
    .max(PROFILE_LIMITS.audience, `Le public ne peut pas dépasser ${PROFILE_LIMITS.audience} caractères.`),
  tone: toneLevelSchema,
  avoidWords: z
    .array(
      z
        .string({ error: "Chaque mot à éviter doit être un texte." })
        .trim()
        .min(1, "Un mot à éviter ne peut pas être vide.")
        .max(PROFILE_LIMITS.avoidWordLength, `Un mot à éviter ne peut pas dépasser ${PROFILE_LIMITS.avoidWordLength} caractères.`),
      { error: "Les mots à éviter doivent former une liste." },
    )
    .max(PROFILE_LIMITS.avoidWords, `Vous pouvez indiquer ${PROFILE_LIMITS.avoidWords} mots à éviter au plus.`),
  instructions: z
    .string({ error: "Les consignes doivent être un texte." })
    .trim()
    .max(PROFILE_LIMITS.instructions, `Les consignes ne peuvent pas dépasser ${PROFILE_LIMITS.instructions} caractères.`),
  authorName: z
    .string({ error: "Le nom de l'auteur doit être un texte." })
    .trim()
    .max(PUBLICATION_LIMITS.authorName, `Le nom de l'auteur ne peut pas dépasser ${PUBLICATION_LIMITS.authorName} caractères.`)
    .optional(),
  authorBio: z
    .string({ error: "La biographie de l'auteur doit être un texte." })
    .trim()
    .max(PUBLICATION_LIMITS.authorBio, `La biographie de l'auteur ne peut pas dépasser ${PUBLICATION_LIMITS.authorBio} caractères.`)
    .optional(),
});

export const EMPTY_WRITING_PROFILE: SiteWritingProfile = {
  activity: "",
  audience: "",
  tone: DEFAULT_TONE,
  avoidWords: [],
  instructions: "",
};

/** Vrai si la fiche ne contient aucune information saisie (le ton seul ne compte pas : il a une valeur par défaut). */
export function isProfileEmpty(profile: Partial<SiteWritingProfile> | null | undefined): boolean {
  if (!profile) return true;
  return (
    !(profile.activity ?? "").trim() &&
    !(profile.audience ?? "").trim() &&
    !(profile.instructions ?? "").trim() &&
    !(profile.avoidWords ?? []).some((w) => w.trim())
  );
}

/** Relit la colonne JSON `avoidWords` de la base : tout ce qui n'est pas une liste de textes est ignoré. */
export function parseStoredAvoidWords(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter((w): w is string => typeof w === "string" && w.trim().length > 0).slice(0, PROFILE_LIMITS.avoidWords);
  } catch {
    return [];
  }
}

/* -------------------------------------------------------------------------- */
/* 2. Brief de contenu                                                         */
/* -------------------------------------------------------------------------- */

export interface BriefWordCount {
  min: number;
  target: number;
  max: number;
}

export interface BriefTerm {
  term: string;
  /** Importance du terme, de 0 à 1. */
  weight: number;
  /** Nombre d'occurrences conseillées dans le texte. */
  occurrences: number;
}

export interface BriefOutlineItem {
  level: 2 | 3;
  title: string;
}

export type ReadabilityLevelId = "very_easy" | "easy" | "fairly_easy" | "fairly_hard" | "hard" | "very_hard";

export interface BriefReadability {
  /** Indice visé (voir `ReadabilityScore.index`). */
  index: number;
  level: ReadabilityLevelId;
}

export interface BriefTopic {
  id: string;
  label: string;
  /** Termes qui signalent que le sujet est traité. */
  terms: string[];
  /** Adresses des pages du top 10 qui traitent le sujet. */
  urls: string[];
  /** Nombre de pages du top 10 qui traitent le sujet. */
  pageCount: number;
}

export interface BriefSource {
  url: string;
  title: string;
  wordCount: number;
  /** Date de lecture (ISO). */
  readAt: string;
}

/** Origine d'une question du brief : relevée dans Google, proposée par l'IA, ou ajoutée à la main (jamais écrasée par une fusion). */
export type BriefQuestionOrigin = "google" | "ai" | "manual";
/** Nature : vraie question (« Autres questions posées », IA) ou recherche associée affichée par Google. */
export type BriefQuestionKind = "question" | "related_search";

export interface BriefQuestion {
  text: string;
  origin: BriefQuestionOrigin;
  kind: BriefQuestionKind;
}

/**
 * État d'une adresse du top 10 lors de la construction du brief :
 * `read` (lue et retenue), `off_topic` (lue mais écartée : ne traite pas le mot-clé), `failed` (illisible), `skipped` (non lue : page du site lui-même).
 */
export type BriefPageStatus = "read" | "off_topic" | "failed" | "skipped";
/** Nature d'un échec ou d'une mise à l'écart, pour le résumé « 5 refusées par le site, 3 hors délai ». */
export type BriefPageIssue = "refused" | "timeout" | "http_error" | "not_html" | "no_text" | "unreachable" | "rejected" | "off_topic" | "own_site" | "other";

export interface BriefPageState {
  url: string;
  /** Rang dans les résultats organiques de Google (1 à 10) ; null si inconnu. */
  position: number | null;
  status: BriefPageStatus;
  /** Absent pour une page lue et retenue. */
  issue?: BriefPageIssue;
  /** Raison en français (échec, mise à l'écart), sans secret. */
  reason?: string;
}

/** Bilan de lecture du top 10 enregistré avec le brief. Absent pour un brief construit avant ce bilan. */
export interface BriefReading {
  /** Résultats organiques relevés dans Google. */
  results: number;
  /** État de chaque adresse, dans l'ordre de Google. */
  pages: BriefPageState[];
  /** Vrai quand trop peu de pages traitent le mot-clé (moins de 3) : termes et longueur sont peu fiables. */
  fragile: boolean;
  /** Vrai quand la longueur conseillée est une fourchette prudente, faute de pages en nombre suffisant. */
  prudentWordCount: boolean;
  /** Vrai quand la cible de longueur a été calée sur le plan proposé (environ `WORDS_PER_OUTLINE_ITEM` mots par intertitre). Absent d'un ancien brief : faux. */
  wordCountFromOutline?: boolean;
}

export interface ContentBrief {
  keyword: string;
  wordCount: BriefWordCount;
  terms: BriefTerm[];
  /** Liste fusionnée affichée et transmise à la génération (Google d'abord, puis IA, sans doublon). */
  questions: string[];
  /**
   * Détail de `questions` avec l'origine de chaque entrée (même ordre). Absent ou vide pour un brief antérieur :
   * toutes les questions sont alors considérées comme « proposées par l'IA ».
   */
  questionDetails?: BriefQuestion[];
  outline: BriefOutlineItem[];
  readability: BriefReadability;
  topics: BriefTopic[];
  tone: ToneLevel;
  sources: BriefSource[];
  /** Bilan de lecture du top 10 (adresses lues, écartées, en échec). Absent pour un brief antérieur ou rempli à la main. */
  reading?: BriefReading;
}

/** Niveaux de lisibilité, du plus facile au plus difficile. `min` : borne basse (incluse) de l'indice. */
export const READABILITY_LEVELS: readonly { id: ReadabilityLevelId; label: string; min: number }[] = [
  { id: "very_easy", label: "Très facile", min: 80 },
  { id: "easy", label: "Facile", min: 70 },
  { id: "fairly_easy", label: "Assez facile", min: 60 },
  { id: "fairly_hard", label: "Assez difficile", min: 50 },
  { id: "hard", label: "Difficile", min: 30 },
  { id: "very_hard", label: "Très difficile", min: Number.NEGATIVE_INFINITY },
];

/**
 * Niveau de lisibilité d'un indice de type Kandel-Moles (adapté au français ; 0-100, peut dépasser ces bornes) :
 * 80 et plus très facile · 70 à moins de 80 facile · 60 à moins de 70 assez facile · 50 à moins de 60 assez difficile ·
 * 30 à moins de 50 difficile · moins de 30 très difficile. Une valeur non numérique donne « très difficile ».
 */
export function readabilityLevel(index: number): { id: ReadabilityLevelId; label: string } {
  const value = Number.isFinite(index) ? index : Number.NEGATIVE_INFINITY;
  const level = READABILITY_LEVELS.find((l) => value >= l.min) ?? READABILITY_LEVELS[READABILITY_LEVELS.length - 1];
  return { id: level.id, label: level.label };
}

export function readabilityLabel(id: ReadabilityLevelId): string {
  return READABILITY_LEVELS.find((l) => l.id === id)?.label ?? "Très difficile";
}

const readabilityIdSchema = z.enum(["very_easy", "easy", "fairly_easy", "fairly_hard", "hard", "very_hard"]);

const nonNegative = z.number().finite().min(0);

const BRIEF_PAGE_ISSUES = ["refused", "timeout", "http_error", "not_html", "no_text", "unreachable", "rejected", "off_topic", "own_site", "other"] as const;

/** Bilan de lecture (facultatif) : une entrée illisible est ignorée, jamais une raison de rejeter le brief. */
const briefReadingSchema = z.object({
  results: z.number().int().min(0).catch(0).default(0),
  pages: z
    .array(
      z.object({
        url: z.string(),
        position: z.number().int().min(0).nullable().catch(null).default(null),
        status: z.enum(["read", "off_topic", "failed", "skipped"]),
        issue: z.enum(BRIEF_PAGE_ISSUES).optional().catch(undefined),
        reason: z.string().max(400).optional().catch(undefined),
      }),
    )
    .catch([])
    .default([]),
  fragile: z.boolean().catch(false).default(false),
  prudentWordCount: z.boolean().catch(false).default(false),
  wordCountFromOutline: z.boolean().optional().catch(undefined),
});

/** Schéma tolérant : relit un brief stocké en base ; toute valeur absente ou invalide reprend sa valeur par défaut. */
export const contentBriefSchema = z.object({
  keyword: z.string().catch("").default(""),
  wordCount: z
    .object({
      min: nonNegative.catch(DEFAULT_WORD_COUNT.min).default(DEFAULT_WORD_COUNT.min),
      target: nonNegative.catch(DEFAULT_WORD_COUNT.target).default(DEFAULT_WORD_COUNT.target),
      max: nonNegative.catch(DEFAULT_WORD_COUNT.max).default(DEFAULT_WORD_COUNT.max),
    })
    .catch({ ...DEFAULT_WORD_COUNT })
    .default({ ...DEFAULT_WORD_COUNT }),
  terms: z
    .array(
      z.object({
        term: z.string().min(1),
        weight: z.number().min(0).max(1).catch(0).default(0),
        occurrences: z.number().int().min(0).catch(1).default(1),
      }),
    )
    .catch([])
    .default([]),
  questions: z.array(z.string()).catch([]).default([]),
  questionDetails: z
    .array(
      z.object({
        text: z.string().min(1),
        origin: z.enum(["google", "ai", "manual"]).catch("ai").default("ai"),
        kind: z.enum(["question", "related_search"]).catch("question").default("question"),
      }),
    )
    .catch([])
    .optional(),
  outline: z
    .array(z.object({ level: z.union([z.literal(2), z.literal(3)]).catch(2).default(2), title: z.string().min(1) }))
    .catch([])
    .default([]),
  readability: z
    .object({
      index: z.number().finite().catch(60).default(60),
      level: readabilityIdSchema.catch("fairly_easy").default("fairly_easy"),
    })
    .catch({ index: 60, level: "fairly_easy" })
    .default({ index: 60, level: "fairly_easy" }),
  topics: z
    .array(
      z.object({
        id: z.string().min(1),
        label: z.string().min(1),
        terms: z.array(z.string()).catch([]).default([]),
        urls: z.array(z.string()).catch([]).default([]),
        pageCount: z.number().int().min(0).catch(0).default(0),
      }),
    )
    .catch([])
    .default([]),
  tone: z
    .number()
    .int()
    .min(1)
    .max(5)
    .transform((v) => v as ToneLevel)
    .catch(DEFAULT_TONE)
    .default(DEFAULT_TONE),
  sources: z
    .array(
      z.object({
        url: z.string(),
        title: z.string().catch("").default(""),
        wordCount: z.number().int().min(0).catch(0).default(0),
        readAt: z.string().catch("").default(""),
      }),
    )
    .catch([])
    .default([]),
  reading: briefReadingSchema.optional().catch(undefined),
});

/** Brief vide pour un mot-clé (avant toute lecture du top 10). */
export function emptyBrief(keyword: string): ContentBrief {
  return {
    keyword: keyword.trim(),
    wordCount: { ...DEFAULT_WORD_COUNT },
    terms: [],
    questions: [],
    questionDetails: [],
    outline: [],
    readability: { index: 60, level: "fairly_easy" },
    topics: [],
    tone: DEFAULT_TONE,
    sources: [],
  };
}

/** Relit un brief stocké (texte JSON) ; tout ce qui est illisible donne un brief vide. */
export function parseStoredBrief(raw: string | null | undefined, keyword = ""): ContentBrief {
  try {
    const parsed = contentBriefSchema.parse(raw ? JSON.parse(raw) : {}) as ContentBrief;
    return parsed.keyword ? parsed : { ...parsed, keyword: keyword.trim() };
  } catch {
    return emptyBrief(keyword);
  }
}

/**
 * Partie du brief demandée au modèle (sortie structurée) : sujets du top 10 avec leurs termes, plan, questions,
 * ton visé. Le reste (longueur, termes pondérés, lisibilité, sources) est calculé localement.
 * Schéma STRICT : toutes les propriétés sont requises.
 */
export const briefAiOutputSchema = z.object({
  topics: z
    .array(
      z.object({
        label: z.string().min(1).max(120),
        terms: z.array(z.string().min(1).max(80)).max(BRIEF_AI_LIMITS.termsPerTopic),
        pageCount: z.number().int().min(0).max(MAX_BRIEF_SOURCES),
      }),
    )
    .max(BRIEF_AI_LIMITS.topics),
  outline: z
    .array(z.object({ level: z.union([z.literal(2), z.literal(3)]), title: z.string().min(1).max(200) }))
    .max(BRIEF_AI_LIMITS.outline),
  questions: z.array(z.string().min(1).max(300)).max(BRIEF_AI_LIMITS.questions),
  tone: z.number().int().min(1).max(5),
});
export type BriefAiOutput = z.infer<typeof briefAiOutputSchema>;

/* -------------------------------------------------------------------------- */
/* 3. Documents                                                                */
/* -------------------------------------------------------------------------- */

export type WritingDocType = "ARTICLE" | "OPTIMIZED_PAGE" | "OTHER";
export type WritingDocStatus = "GENERATING" | "DRAFT" | "IN_REVIEW" | "VALIDATED";
export type WritingVersionKind = "AI_GENERATION" | "MANUAL_SAVE" | "AI_COMMAND";

export const WRITING_DOC_TYPES: readonly WritingDocType[] = ["ARTICLE", "OPTIMIZED_PAGE", "OTHER"];
export const WRITING_DOC_STATUSES: readonly WritingDocStatus[] = ["GENERATING", "DRAFT", "IN_REVIEW", "VALIDATED"];
export const WRITING_VERSION_KINDS: readonly WritingVersionKind[] = ["AI_GENERATION", "MANUAL_SAVE", "AI_COMMAND"];

export const WRITING_DOC_TYPE_LABELS: Record<WritingDocType, string> = {
  ARTICLE: "Article",
  OPTIMIZED_PAGE: "Page optimisée",
  OTHER: "Autre contenu",
};

export const WRITING_DOC_STATUS_LABELS: Record<WritingDocStatus, string> = {
  GENERATING: "Génération en cours",
  DRAFT: "Brouillon",
  IN_REVIEW: "En relecture",
  VALIDATED: "Validé",
};

export const WRITING_VERSION_KIND_LABELS: Record<WritingVersionKind, string> = {
  AI_GENERATION: "Génération IA",
  MANUAL_SAVE: "Enregistrement manuel",
  AI_COMMAND: "Commande IA",
};

/** Document complet (dates en ISO). `siteId` est nul quand le site a été supprimé ; `siteDomain` permet de le reconnaître. */
export interface WritingDocumentDto {
  id: string;
  siteId: string | null;
  siteDomain: string;
  keyword: string;
  locationCode: number | null;
  languageCode: string;
  title: string;
  type: WritingDocType;
  status: WritingDocStatus;
  brief: ContentBrief;
  /** HTML de l'éditeur. */
  content: string;
  sourceUrl: string | null;
  /** Utilisateur de l'outil (« vous ») : ce n'est PAS l'auteur affiché de l'article (voir `authorName`). */
  author: string;
  createdAt: string;
  updatedAt: string;
  /*
   * Champs de publication (« seo-rivaliser »). Facultatifs dans le type pour les documents construits ailleurs ;
   * `toDocumentDto` les renseigne toujours (null / [] pour un document antérieur).
   */
  /** Auteur affiché de l'article (signature, données structurées). */
  authorName?: string | null;
  authorBio?: string | null;
  /** Sources citées par l'article. */
  sources?: WritingSourceLink[];
  slug?: string | null;
  /** JSON-LD généré (texte JSON : un objet ou un tableau d'objets). */
  structuredData?: string | null;
  /** Balise <title> retenue ; `title` reste le titre (H1) du document. */
  seoTitle?: string | null;
  metaDescription?: string | null;
  /**
   * Constats du validateur de l'audit sur `structuredData`, calculés à chaque lecture par `toDocumentDto` :
   * liste vide si le JSON-LD est absent (document antérieur) ou sans défaut. `error` : balisage à corriger ; `warning` : amélioration conseillée.
   */
  structuredDataFindings?: { severity: "error" | "warning"; message: string }[];
}

/** Source citée par un article (clés du contrat de données : `titre`, `url`). */
export interface WritingSourceLink {
  titre: string;
  url: string;
}

/** Relit la colonne JSON `sources` : toute entrée illisible est ignorée, une valeur illisible donne une liste vide. */
export function parseStoredSources(raw: string | null | undefined): WritingSourceLink[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    const out: WritingSourceLink[] = [];
    for (const item of value) {
      if (typeof item !== "object" || item === null) continue;
      const titre = (item as { titre?: unknown }).titre;
      const url = (item as { url?: unknown }).url;
      if (typeof url !== "string" || !isHttpUrl(url)) continue;
      out.push({ titre: typeof titre === "string" ? titre.trim().slice(0, PUBLICATION_LIMITS.sourceTitle) : "", url: url.trim() });
      if (out.length >= PUBLICATION_LIMITS.sources) break;
    }
    return out;
  } catch {
    return [];
  }
}

export interface WritingVersionStamp {
  id: string;
  kind: WritingVersionKind;
  label: string | null;
  createdAt: string;
}

/** Ligne de la liste des documents : sans brief ni contenu. */
export interface WritingDocumentSummary {
  id: string;
  siteId: string | null;
  siteDomain: string;
  keyword: string;
  locationCode: number | null;
  languageCode: string;
  title: string;
  type: WritingDocType;
  status: WritingDocStatus;
  sourceUrl: string | null;
  wordCount: number;
  lastVersion: WritingVersionStamp | null;
  createdAt: string;
  updatedAt: string;
}

export interface WritingVersionDto {
  id: string;
  documentId: string;
  kind: WritingVersionKind;
  label: string | null;
  title: string;
  content: string;
  createdAt: string;
}

/** Version sans contenu (historique). */
export interface WritingVersionSummary {
  id: string;
  documentId: string;
  kind: WritingVersionKind;
  label: string | null;
  title: string;
  wordCount: number;
  createdAt: string;
}

/** Adresse http(s) : toute autre forme (javascript:, ftp:, texte libre) est refusée. */
export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return (url.protocol === "http:" || url.protocol === "https:") && url.hostname.length > 0;
  } catch {
    return false;
  }
}

export const HTTP_URL_ERROR = "L'adresse doit commencer par http:// ou https://.";

const httpUrlSchema = z
  .string({ error: "L'adresse doit être un texte." })
  .trim()
  .max(2048, "L'adresse est trop longue.")
  .refine(isHttpUrl, HTTP_URL_ERROR);

const keywordSchema = z
  .string({ error: "Indiquez le mot-clé cible." })
  .trim()
  .min(1, "Indiquez le mot-clé cible.")
  .max(MAX_KEYWORD_LENGTH, `Le mot-clé ne peut pas dépasser ${MAX_KEYWORD_LENGTH} caractères.`);

const titleSchema = z
  .string({ error: "Le titre doit être un texte." })
  .trim()
  .max(MAX_TITLE_LENGTH, `Le titre ne peut pas dépasser ${MAX_TITLE_LENGTH} caractères.`);

const contentSchema = z
  .string({ error: "Le contenu doit être un texte." })
  .max(MAX_CONTENT_LENGTH, `Le contenu ne peut pas dépasser ${MAX_CONTENT_LENGTH} caractères.`);

const docTypeSchema = z.enum(["ARTICLE", "OPTIMIZED_PAGE", "OTHER"], { error: "Le type de document est invalide." });
const docStatusSchema = z.enum(["GENERATING", "DRAFT", "IN_REVIEW", "VALIDATED"], { error: "Le statut du document est invalide." });
const versionKindSchema = z.enum(["AI_GENERATION", "MANUAL_SAVE", "AI_COMMAND"], { error: "Le type de version est invalide." });

/** Une chaîne vide saisie dans un formulaire équivaut à une valeur absente. */
const emptyToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

export const createDocumentSchema = z.object({
  keyword: keywordSchema,
  title: z.preprocess(emptyToUndefined, titleSchema.optional()),
  type: docTypeSchema.optional(),
  brief: contentBriefSchema.optional(),
  sourceUrl: z.preprocess(emptyToUndefined, httpUrlSchema.optional()),
  locationCode: z.number({ error: "Le code de localisation est invalide." }).int().positive().optional(),
  languageCode: z
    .string({ error: "Le code de langue est invalide." })
    .trim()
    .regex(/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/, "Le code de langue est invalide (ex. fr).")
    .optional(),
});
export type CreateDocumentRequest = z.infer<typeof createDocumentSchema>;

/** Texte facultatif effaçable : chaîne vide ou null = effacer (null) ; absent = ne pas modifier. */
const nullableText = (max: number, label: string) =>
  z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? null : v),
    z.string({ error: `${label} doit être un texte.` }).trim().max(max, `${label} ne peut pas dépasser ${max} caractères.`).nullable(),
  );

const sourceLinkSchema = z.object({
  titre: z
    .string({ error: "Le titre de la source doit être un texte." })
    .trim()
    .max(PUBLICATION_LIMITS.sourceTitle, `Le titre d'une source ne peut pas dépasser ${PUBLICATION_LIMITS.sourceTitle} caractères.`),
  url: httpUrlSchema,
});

const slugSchema = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  z
    .string({ error: "Le slug doit être un texte." })
    .trim()
    .max(PUBLICATION_LIMITS.slug, `Le slug ne peut pas dépasser ${PUBLICATION_LIMITS.slug} caractères.`)
    .regex(SLUG_PATTERN, "Le slug ne peut contenir que des lettres minuscules sans accent, des chiffres et des tirets simples.")
    .nullable(),
);

export const updateDocumentSchema = z
  .object({
    title: titleSchema.optional(),
    content: contentSchema.optional(),
    status: docStatusSchema.optional(),
    brief: contentBriefSchema.optional(),
    authorName: nullableText(PUBLICATION_LIMITS.authorName, "Le nom de l'auteur").optional(),
    authorBio: nullableText(PUBLICATION_LIMITS.authorBio, "La biographie de l'auteur").optional(),
    sources: z
      .array(sourceLinkSchema, { error: "Les sources doivent former une liste." })
      .max(PUBLICATION_LIMITS.sources, `Vous pouvez indiquer ${PUBLICATION_LIMITS.sources} sources au plus.`)
      .optional(),
    slug: slugSchema.optional(),
    seoTitle: nullableText(PUBLICATION_LIMITS.seoTitle, "Le titre SEO").optional(),
    metaDescription: nullableText(PUBLICATION_LIMITS.metaDescription, "La méta-description").optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: "Aucune modification à enregistrer." });
export type UpdateDocumentRequest = z.infer<typeof updateDocumentSchema>;

export const saveVersionSchema = z.object({
  kind: versionKindSchema.default("MANUAL_SAVE"),
  label: z
    .string({ error: "Le libellé doit être un texte." })
    .trim()
    .max(MAX_LABEL_LENGTH, `Le libellé ne peut pas dépasser ${MAX_LABEL_LENGTH} caractères.`)
    .optional(),
  title: titleSchema.optional(),
  content: contentSchema,
});
export type SaveVersionRequest = z.infer<typeof saveVersionSchema>;

/* -------------------------------------------------------------------------- */
/* 4. Notes en direct                                                          */
/* -------------------------------------------------------------------------- */

export interface TopicScore {
  topicId: string;
  label: string;
  /** Note du sujet, de 0 à 100. */
  score: number;
  covered: boolean;
  termsFound: string[];
  termsMissing: string[];
}

export interface ContentScore {
  score: number;
  perTopic: TopicScore[];
}

export type SeoCheckStatus = "pass" | "warn" | "fail";

/** Catalogue des contrôles SEO, dans l'ordre d'affichage. */
export const SEO_CHECK_IDS = [
  "keyword_in_title",
  "keyword_in_intro",
  "keyword_in_h2",
  "recommended_terms",
  "title_present",
  "title_length",
  "image_alts",
  "internal_links",
  "keyword_stuffing",
  "length_in_range",
] as const;
export type SeoCheckId = (typeof SEO_CHECK_IDS)[number];

export const SEO_CHECK_LABELS: Record<SeoCheckId, string> = {
  keyword_in_title: "Mot-clé cible dans le titre",
  keyword_in_intro: "Mot-clé cible dans l'introduction",
  keyword_in_h2: "Mot-clé cible dans un intertitre H2",
  recommended_terms: "Termes recommandés présents",
  title_present: "Titre renseigné",
  title_length: "Longueur du titre",
  image_alts: "Textes alternatifs des images",
  internal_links: "Liens internes",
  keyword_stuffing: "Densité du mot-clé (bourrage)",
  length_in_range: "Longueur du texte dans la fourchette conseillée",
};

export interface SeoCheck {
  id: SeoCheckId;
  label: string;
  status: SeoCheckStatus;
  detail: string;
}

export interface SeoScore {
  score: number;
  checks: SeoCheck[];
}

export interface ReadabilityScore {
  /** Indice adapté au français (type Kandel-Moles) : 0-100, peut sortir de ces bornes pour les textes extrêmes. */
  index: number;
  level: ReadabilityLevelId;
  label: string;
  targetIndex: number | null;
  /** Indice moyen des pages du top 10. */
  topAverage: number | null;
}

export interface ToneSentence {
  text: string;
  level: ToneLevel;
  /** Écart absolu avec le ton visé (en niveaux). */
  distance: number;
}

export interface ToneScore {
  level: ToneLevel;
  label: string;
  targetLevel: ToneLevel;
  /** Phrases les plus éloignées du ton visé, de la plus éloignée à la moins éloignée. */
  farSentences: ToneSentence[];
}

/** Phrase surlignée : positions dans le texte brut (`start` inclus, `end` exclu). */
export interface HighlightedSentence {
  start: number;
  end: number;
  text: string;
  topicId: string | null;
}

export interface TopicHighlights {
  sentences: HighlightedSentence[];
  missingTopicIds: string[];
}

export interface ContentScores {
  content: ContentScore;
  seo: SeoScore;
  readability: ReadabilityScore;
  tone: ToneScore;
  topics: TopicHighlights;
}

/* -------------------------------------------------------------------------- */
/* 5. Commandes sur la sélection                                               */
/* -------------------------------------------------------------------------- */

export type SelectionCommand = "rephrase" | "expand" | "summarize" | "continue" | "ask";

export interface SelectionCommandInfo {
  id: SelectionCommand;
  label: string;
  description: string;
  /** Effort de raisonnement conseillé pour cette commande. */
  effort: "low";
}

export const SELECTION_COMMANDS: readonly SelectionCommandInfo[] = [
  { id: "rephrase", label: "Reformuler", description: "Réécrit la sélection avec d'autres mots, sans changer le sens.", effort: "low" },
  { id: "expand", label: "Développer", description: "Enrichit la sélection avec des précisions et des exemples.", effort: "low" },
  { id: "summarize", label: "Résumer", description: "Condense la sélection en gardant l'essentiel.", effort: "low" },
  { id: "continue", label: "Rédiger la suite", description: "Écrit la suite du texte à partir de la sélection.", effort: "low" },
  { id: "ask", label: "Poser une question", description: "Répond à votre question à propos de la sélection.", effort: "low" },
];

export const selectionCommandRequestSchema = z
  .object({
    command: z.enum(["rephrase", "expand", "summarize", "continue", "ask"], { error: "La commande est inconnue." }),
    selection: z
      .string({ error: "Sélectionnez d'abord un passage du texte." })
      .trim()
      .min(1, "Sélectionnez d'abord un passage du texte.")
      .max(MAX_SELECTION_LENGTH, `La sélection ne peut pas dépasser ${MAX_SELECTION_LENGTH} caractères.`),
    context: z
      .string({ error: "Le contexte doit être un texte." })
      .max(MAX_CONTEXT_LENGTH, `Le contexte ne peut pas dépasser ${MAX_CONTEXT_LENGTH} caractères.`)
      .optional(),
    question: z
      .string({ error: "La question doit être un texte." })
      .trim()
      .max(MAX_QUESTION_LENGTH, `La question ne peut pas dépasser ${MAX_QUESTION_LENGTH} caractères.`)
      .optional(),
    instruction: z
      .string({ error: "La consigne doit être un texte." })
      .trim()
      .max(MAX_INSTRUCTION_LENGTH, `La consigne ne peut pas dépasser ${MAX_INSTRUCTION_LENGTH} caractères.`)
      .optional(),
  })
  .superRefine((value, ctx) => {
    if (value.command === "ask" && !value.question) {
      ctx.addIssue({ code: "custom", path: ["question"], message: "Posez votre question." });
    }
  });
export type SelectionCommandRequest = z.infer<typeof selectionCommandRequestSchema>;

export function selectionCommandLabel(command: SelectionCommand): string {
  return SELECTION_COMMANDS.find((c) => c.id === command)?.label ?? command;
}

/* -------------------------------------------------------------------------- */
/* 6. Titres et descriptions                                                   */
/* -------------------------------------------------------------------------- */

export const TITLE_LENGTH = { min: 30, ideal: 55, max: 60 } as const;
export const DESCRIPTION_LENGTH = { min: 70, ideal: 140, max: 160 } as const;
export const PROPOSALS_COUNT = 3;

export type LengthKind = "title" | "description";
export type LengthStatus = "ok" | "short" | "long";

/** Contrôle de longueur (en caractères, espaces de bord retirés) : trop court sous le minimum, trop long au-dessus du maximum. */
export function lengthStatus(kind: LengthKind, text: string): LengthStatus {
  const bounds = kind === "title" ? TITLE_LENGTH : DESCRIPTION_LENGTH;
  const length = (text ?? "").trim().length;
  if (length < bounds.min) return "short";
  if (length > bounds.max) return "long";
  return "ok";
}

export interface LengthProposal {
  text: string;
  length: number;
  status: LengthStatus;
}

export interface TitleDescriptionProposals {
  titles: LengthProposal[];
  descriptions: LengthProposal[];
}

export function buildProposal(kind: LengthKind, text: string): LengthProposal {
  const clean = (text ?? "").trim();
  return { text: clean, length: clean.length, status: lengthStatus(kind, clean) };
}

/** Sortie structurée du modèle : exactement trois titres et trois descriptions. Schéma STRICT. */
export const titleProposalsAiSchema = z.object({
  titles: z.array(z.string().min(1).max(200)).length(PROPOSALS_COUNT),
  descriptions: z.array(z.string().min(1).max(400)).length(PROPOSALS_COUNT),
});
export type TitleProposalsAiOutput = z.infer<typeof titleProposalsAiSchema>;

/** Sortie du modèle vers des propositions avec contrôle de longueur. */
export function toTitleDescriptionProposals(output: TitleProposalsAiOutput): TitleDescriptionProposals {
  return {
    titles: output.titles.map((t) => buildProposal("title", t)),
    descriptions: output.descriptions.map((d) => buildProposal("description", d)),
  };
}

export const titleProposalsRequestSchema = z.object({
  keyword: keywordSchema,
  /** Titre actuel, à titre d'indication. */
  title: titleSchema.optional(),
  content: contentSchema.optional(),
});
export type TitleProposalsRequest = z.infer<typeof titleProposalsRequestSchema>;

/* -------------------------------------------------------------------------- */
/* 7. Optimisation d'une page existante                                        */
/* -------------------------------------------------------------------------- */

export const pageOptimizationRequestSchema = z.object({
  url: z
    .string({ error: "Indiquez l'adresse de la page à optimiser." })
    .trim()
    .min(1, "Indiquez l'adresse de la page à optimiser.")
    .max(2048, "L'adresse est trop longue.")
    .refine(isHttpUrl, HTTP_URL_ERROR),
  keyword: keywordSchema.optional(),
});
export type PageOptimizationRequest = z.infer<typeof pageOptimizationRequestSchema>;

export const PAGE_SUGGESTION_KINDS = ["title", "description", "heading", "content", "image_alt", "internal_link", "keyword"] as const;
export type PageSuggestionKind = (typeof PAGE_SUGGESTION_KINDS)[number];

export const PAGE_SUGGESTION_KIND_LABELS: Record<PageSuggestionKind, string> = {
  title: "Titre",
  description: "Meta description",
  heading: "Intertitre",
  content: "Contenu",
  image_alt: "Texte alternatif d'image",
  internal_link: "Lien interne",
  keyword: "Mot-clé",
};

export interface PageSuggestion {
  id: string;
  kind: PageSuggestionKind;
  /** Extrait de la page concerné par la correction. */
  target: string;
  proposal: string;
  reason: string;
}

/** Sortie structurée du modèle (sans identifiant, attribué localement). Schéma STRICT. */
export const pageSuggestionsAiSchema = z.object({
  suggestions: z
    .array(
      z.object({
        kind: z.enum(PAGE_SUGGESTION_KINDS),
        target: z.string().max(500),
        proposal: z.string().min(1).max(2000),
        reason: z.string().min(1).max(500),
      }),
    )
    .max(MAX_PAGE_SUGGESTIONS),
});
export type PageSuggestionsAiOutput = z.infer<typeof pageSuggestionsAiSchema>;

/** Sortie du modèle vers des suggestions avec identifiants stables (rang dans la liste). */
export function toPageSuggestions(output: PageSuggestionsAiOutput): PageSuggestion[] {
  return output.suggestions.map((s, i) => ({ id: `s${i + 1}`, ...s }));
}
