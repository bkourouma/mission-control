/**
 * Brief de contenu à partir des 10 premiers résultats de Google.
 *
 * Déroulé : relevé des résultats (cache de 30 jours), lecture des pages, calculs locaux (longueur, termes pondérés,
 * lisibilité, intertitres fréquents, sources), puis UN SEUL appel IA à sortie structurée pour regrouper les pages en sujets,
 * proposer un plan, relever les questions des lecteurs et estimer le ton. Les adresses et le nombre de pages de chaque sujet
 * sont recalculés localement : on ne fait jamais confiance au modèle pour ces valeurs.
 *
 * Le texte des pages concurrentes est une DONNÉE : chaque page est placée dans son propre bloc `wrapUntrusted`.
 */
import { HttpError } from "@/lib/http";
import { normalizeKeyword } from "@/lib/seo/keywords-research/types";
import type { AiSystemBlock } from "@/lib/seo/ai/types";
import { defaultAiPort, type AiPort } from "./ai-port";
import { averageReadability, computeWordCountRange, extractTerms, matchTopicsToPages, mostFrequentHeadings } from "./brief-stats";
import { mergeBriefQuestions, readStoredPaaQuestions, type PaaQuestionStore } from "./brief-questions";
import { createPrismaPaaQuestionStore } from "./brief-questions-store";
import { readCompetitorPages, type PageReadFailure, type ReadPage } from "./page-reader";
import { profileBlock, rulesBlock, wrapUntrusted } from "./prompt-kit";
import { getSerpTop10 } from "./serp-top10";
import {
  BRIEF_AI_LIMITS,
  DEFAULT_TONE,
  MAX_BRIEF_SOURCES,
  TONE_LEVELS,
  briefAiOutputSchema,
  isToneLevel,
  type BriefTerm,
  type ContentBrief,
  type SiteWritingProfile,
  type ToneLevel,
} from "./types";

export interface BriefDeps {
  ai?: AiPort;
  getSerp?: typeof getSerpTop10;
  readPages?: typeof readCompetitorPages;
  /** Questions déjà relevées dans Google pour ce mot-clé (table `SeoPaaQuestion`). Défaut : lecture Prisma. */
  paaStore?: PaaQuestionStore;
  now?: () => Date;
}

export interface BriefInput {
  site: { id: string; name: string; domain: string; country: string; language: string };
  documentId: string;
  keyword: string;
  locationCode: number;
  languageCode: string;
  profile: SiteWritingProfile | null;
  refresh?: boolean;
}

export interface BriefResult {
  brief: ContentBrief;
  unreadable: PageReadFailure[];
  serp: { fromCache: boolean; collectedAt: string; costUsd: number; count: number };
  aiCostUsd: number;
  model: string;
}

/** Texte transmis au modèle pour une page (titre et intertitres compris), en caractères. */
export const BRIEF_PAGE_MAX_CHARS = 5_000;
/** Texte transmis au modèle pour l'ensemble des pages, en caractères. */
export const BRIEF_PAGES_TOTAL_MAX_CHARS = 40_000;
const MAX_OUTPUT_TOKENS = 4_000;
const MAX_HEADINGS_PER_PAGE = 25;
const MAX_HEADING_CHARS = 120;
const FREQUENT_HEADINGS_LIMIT = 15;
const LOCAL_TERMS_LIMIT = 30;

const NO_READABLE_PAGE_MESSAGE = "Aucune page du top 10 n'a pu être lue : le brief n'a pas été créé.";

const BRIEF_RULES =
  `Vous recevez le mot-clé cible et jusqu'à ${MAX_BRIEF_SOURCES} pages concurrentes, chacune dans son propre bloc de données. ` +
  "Analysez ces pages puis : " +
  `1) regroupez-les en sujets (${BRIEF_AI_LIMITS.topics} au plus) : chaque sujet porte un libellé court et les termes (${BRIEF_AI_LIMITS.termsPerTopic} au plus) qui permettent de reconnaître qu'une page le traite, ` +
  "avec le nombre de pages qui le traitent ; " +
  `2) proposez un plan d'article (${BRIEF_AI_LIMITS.outline} intertitres au plus, niveaux 2 et 3) qui couvre les sujets essentiels dans un ordre logique ; ` +
  `3) relevez les questions que se posent les lecteurs (${BRIEF_AI_LIMITS.questions} au plus), formulées comme le lecteur les poserait ; ` +
  `4) indiquez le ton dominant des pages, de 1 à 5 : ${TONE_LEVELS.map((t) => `${t.id} = ${t.label}`).join(", ")}. ` +
  "Basez-vous uniquement sur ce que disent les pages : n'inventez aucun sujet ni aucune question absents des données.";

type BriefRequestPage = Pick<ReadPage, "url" | "title" | "headings" | "text">;

/** Page concurrente mise en forme pour le modèle : titre, intertitres, puis texte. */
function pageBody(page: BriefRequestPage): string {
  const lines: string[] = [`Titre : ${page.title.trim() || "(sans titre)"}`];
  const headings = page.headings
    .slice(0, MAX_HEADINGS_PER_PAGE)
    .map((h) => `${h.level === 2 ? "H2" : "H3"} : ${h.text.replace(/\s+/g, " ").trim().slice(0, MAX_HEADING_CHARS)}`);
  if (headings.length) lines.push("Intertitres :", ...headings);
  lines.push("Texte :", page.text);
  return lines.join("\n");
}

/**
 * Prompt du brief. `system` : règles sur les données, fiche du site, consigne de tâche (tout est stable).
 * `user` : mot-clé, intertitres fréquents, termes locaux, puis chaque page concurrente dans son bloc de données.
 */
export function buildBriefRequest(p: {
  keyword: string;
  profile: SiteWritingProfile | null;
  site: { name: string; domain: string };
  headings: { level: 2 | 3; text: string; pages: number }[];
  terms: BriefTerm[];
  pages: BriefRequestPage[];
}): { system: AiSystemBlock[]; user: string; maxOutputTokens: number } {
  const system: AiSystemBlock[] = [rulesBlock()];
  const profile = profileBlock(p.profile, p.site);
  if (profile) system.push(profile);
  system.push({ text: BRIEF_RULES, stable: true });

  const parts: string[] = [`Mot-clé cible :\n${wrapUntrusted("mot-cle", p.keyword.trim())}`];
  if (p.headings.length) {
    const list = p.headings.map((h) => `${h.level === 2 ? "H2" : "H3"} (${h.pages} page${h.pages > 1 ? "s" : ""}) : ${h.text}`).join("\n");
    parts.push(`Intertitres les plus fréquents :\n${wrapUntrusted("intertitres-frequents", list)}`);
  }
  if (p.terms.length) {
    parts.push(`Termes les plus employés :\n${wrapUntrusted("termes-frequents", p.terms.map((t) => t.term).join(", "))}`);
  }

  let remaining = BRIEF_PAGES_TOTAL_MAX_CHARS;
  const blocks: string[] = [];
  for (const page of p.pages) {
    if (remaining <= 0) break;
    const cap = Math.min(BRIEF_PAGE_MAX_CHARS, remaining);
    const body = pageBody(page);
    blocks.push(wrapUntrusted(page.url, body, cap));
    remaining -= Math.min(body.length, cap);
  }
  parts.push(`Pages concurrentes (${blocks.length}) :\n${blocks.join("\n\n")}`);
  return { system, user: parts.join("\n\n"), maxOutputTokens: MAX_OUTPUT_TOKENS };
}

/** Ton du modèle s'il est entre 1 et 5, sinon celui de la fiche du site, sinon le ton neutre. */
function pickTone(aiTone: number, profile: SiteWritingProfile | null): ToneLevel {
  if (isToneLevel(aiTone)) return aiTone;
  if (profile && isToneLevel(profile.tone)) return profile.tone;
  return DEFAULT_TONE;
}

export async function generateBrief(input: BriefInput, deps: BriefDeps = {}): Promise<BriefResult> {
  const ai = deps.ai ?? defaultAiPort;
  const getSerp = deps.getSerp ?? getSerpTop10;
  const readPages = deps.readPages ?? readCompetitorPages;
  const now = deps.now;
  const keyword = input.keyword.trim();

  const serp = await getSerp(
    { keyword, locationCode: input.locationCode, languageCode: input.languageCode, refresh: input.refresh },
    now ? { now } : {},
  );
  const { pages, failures } = await readPages(
    serp.rows.map((r) => r.url),
    now ? { now } : {},
  );
  if (pages.length === 0) throw new HttpError(422, NO_READABLE_PAGE_MESSAGE);

  const texts = pages.map((p) => p.text);
  const wordCount = computeWordCountRange(pages.map((p) => p.wordCount));
  const readability = averageReadability(texts);
  const headings = mostFrequentHeadings(pages, FREQUENT_HEADINGS_LIMIT);
  const terms = extractTerms(texts, keyword);

  const request = buildBriefRequest({
    keyword,
    profile: input.profile,
    site: input.site,
    headings,
    terms: terms.slice(0, LOCAL_TERMS_LIMIT),
    pages,
  });
  const result = await ai.aiComplete({
    usage: "brief",
    system: request.system,
    user: request.user,
    effort: "medium",
    maxOutputTokens: request.maxOutputTokens,
    schemaName: "brief_contenu",
    schema: briefAiOutputSchema,
    siteId: input.site.id,
    documentId: input.documentId,
  });
  const out = result.data;
  const stored = await readStoredPaaQuestions(deps.paaStore ?? createPrismaPaaQuestionStore(), {
    siteId: input.site.id,
    keyword: normalizeKeyword(keyword),
  });
  const merged = mergeBriefQuestions({
    peopleAlsoAsk: serp.peopleAlsoAsk,
    stored,
    relatedSearches: serp.relatedSearches,
    ai: out.questions,
  });

  const brief: ContentBrief = {
    keyword,
    wordCount,
    terms,
    questions: merged.questions,
    questionDetails: merged.questionDetails,
    outline: out.outline,
    readability,
    topics: matchTopicsToPages(out.topics, pages),
    tone: pickTone(out.tone, input.profile),
    sources: pages.map((p) => ({ url: p.url, title: p.title.trim() || p.h1?.trim() || p.url, wordCount: p.wordCount, readAt: p.readAt })),
  };

  return {
    brief,
    unreadable: failures,
    serp: { fromCache: serp.fromCache, collectedAt: serp.collectedAt, costUsd: serp.costUsd, count: serp.rows.length },
    aiCostUsd: result.usage.costUsd,
    model: result.model,
  };
}
