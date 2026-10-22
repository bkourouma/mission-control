/**
 * Optimisation d'une page existante du site : lecture de la page (gratuite, limitée au domaine du site), notes
 * éventuelles, puis UN seul appel IA à sortie structurée qui propose des corrections précises.
 *
 * Rien n'est écrit en base ici : la route crée le document une fois l'analyse réussie.
 * Le texte de la page est une DONNÉE : il est toujours placé entre balises par `wrapUntrusted`.
 */
import { HttpError } from "@/lib/http";
import type { AiSystemBlock } from "@/lib/seo/ai/types";
import { defaultAiPort, type AiPort } from "./ai-port";
import { sanitizeEditorHtml } from "./editor-html";
import { readSitePage, type ReadPage } from "./page-reader";
import { profileBlock, rulesBlock, wrapUntrusted } from "./prompt-kit";
import { getContentScorer, type ScoreContentFn } from "./scoring-port";
import {
  DESCRIPTION_LENGTH,
  MAX_KEYWORD_LENGTH,
  MAX_PAGE_SUGGESTIONS,
  TITLE_LENGTH,
  emptyBrief,
  pageSuggestionsAiSchema,
  toPageSuggestions,
  type ContentScores,
  type PageSuggestion,
  type SiteWritingProfile,
} from "./types";

export interface OptimizeDeps {
  ai?: AiPort;
  readPage?: typeof readSitePage;
  /** Calcul des notes ; `null` : pas de notes. Par défaut, le calcul branché dans `scoring-port`. */
  scoreContent?: ScoreContentFn | null;
  now?: () => Date;
}

export interface OptimizeInput {
  site: { id: string; name: string; domain: string; country: string; language: string };
  url: string;
  keyword?: string | null;
  profile: SiteWritingProfile | null;
}

export interface OptimizeResult {
  page: ReadPage;
  keyword: string;
  html: string;
  scores: ContentScores | null;
  suggestions: PageSuggestion[];
  costUsd: number;
  model: string;
}

/** Texte de la page transmis au modèle (caractères). */
const MAX_PAGE_TEXT_CHARS = 12_000;
const MAX_OUTPUT_TOKENS = 4_000;

const OPTIMIZE_RULES =
  `Proposez au plus ${MAX_PAGE_SUGGESTIONS} corrections précises pour améliorer le référencement de la page décrite par l'utilisateur. ` +
  "Pour chaque correction, indiquez : le type (titre, meta description, intertitre, contenu, texte alternatif d'image, lien interne ou mot-clé), " +
  "l'extrait de la page concerné (vide s'il s'agit d'un ajout), la proposition prête à être reprise telle quelle, et la raison en une phrase. " +
  `Le titre fait de ${TITLE_LENGTH.min} à ${TITLE_LENGTH.max} caractères et la meta description de ${DESCRIPTION_LENGTH.min} à ${DESCRIPTION_LENGTH.max} caractères. ` +
  "Le mot-clé cible figure dans le titre H1 et dans l'introduction, sans bourrage. " +
  "Signalez les images sans texte alternatif et les occasions de maillage interne vers d'autres pages du site. " +
  "N'inventez jamais un fait, un chiffre, une source ou une citation : si une information manque, dites-le dans la raison plutôt que de la créer. " +
  "Classez les corrections de la plus utile à la moins utile.";

/** Échappe le texte pour l'insérer comme contenu HTML. */
function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function compact(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * Texte d'une page lue en HTML compatible éditeur : titre H1 en tête s'il existe, intertitres H2 / H3 reconnus
 * par leur texte, le reste en paragraphes. Le résultat est nettoyé par `sanitizeEditorHtml`.
 */
export function pageToEditorHtml(page: ReadPage): string {
  const headingLevels = new Map<string, 2 | 3>();
  for (const h of page.headings) {
    const key = compact(h.text);
    if (key && !headingLevels.has(key)) headingLevels.set(key, h.level);
  }
  const h1 = page.h1 ? compact(page.h1) : "";
  const parts: string[] = [];
  if (h1) parts.push(`<h1>${escapeHtml(h1)}</h1>`);
  let h1Skipped = !h1;
  for (const line of page.text.split("\n")) {
    const text = compact(line);
    if (!text) continue;
    if (!h1Skipped && text === h1) {
      h1Skipped = true;
      continue;
    }
    const level = headingLevels.get(text);
    parts.push(level ? `<h${level}>${escapeHtml(text)}</h${level}>` : `<p>${escapeHtml(text)}</p>`);
  }
  return sanitizeEditorHtml(parts.join("\n"));
}

/** Résumé en texte des notes calculées, pour guider le modèle. */
function scoresSummary(scores: ContentScores): string {
  const lines = [
    `Note de contenu : ${scores.content.score}/100`,
    `Note SEO : ${scores.seo.score}/100`,
    `Lisibilité : ${scores.readability.label} (indice ${Math.round(scores.readability.index)})`,
    `Ton relevé : ${scores.tone.label}`,
  ];
  for (const c of scores.seo.checks.filter((check) => check.status !== "pass")) {
    lines.push(`- ${c.label} (${c.status === "fail" ? "à corriger" : "à surveiller"}) : ${c.detail}`);
  }
  const missing = scores.content.perTopic.filter((t) => !t.covered).map((t) => t.label);
  if (missing.length) lines.push(`Sujets peu traités : ${missing.join(", ")}`);
  return lines.join("\n");
}

export function buildOptimizeRequest(p: {
  keyword: string;
  profile: SiteWritingProfile | null;
  site: { name: string; domain: string };
  page: ReadPage;
  scores: ContentScores | null;
}): { system: AiSystemBlock[]; user: string; maxOutputTokens: number } {
  const system: AiSystemBlock[] = [rulesBlock()];
  const profile = profileBlock(p.profile, p.site);
  if (profile) system.push(profile);
  system.push({ text: OPTIMIZE_RULES, stable: true });

  const { page } = p;
  const headings = page.headings.map((h) => `H${h.level} : ${h.text}`).join("\n");
  const parts: string[] = [
    `Mot-clé cible :\n${wrapUntrusted("mot-cle", p.keyword.trim())}`,
    `Titre de la page (balise title) :\n${wrapUntrusted("page", page.title || "(absent)")}`,
    `Meta description :\n${wrapUntrusted("page", page.metaDescription?.trim() || "(absente)")}`,
    `Titre H1 :\n${wrapUntrusted("page", page.h1?.trim() || "(absent)")}`,
    `Intertitres :\n${wrapUntrusted("page", headings || "(aucun)")}`,
    `Images : ${page.imagesCount}. Mots : ${page.wordCount}.`,
    `Texte de la page :\n${wrapUntrusted("page", page.text, MAX_PAGE_TEXT_CHARS)}`,
  ];
  if (p.scores) parts.push(`Notes calculées sur la page :\n${wrapUntrusted("notes", scoresSummary(p.scores))}`);
  return { system, user: parts.join("\n\n"), maxOutputTokens: MAX_OUTPUT_TOKENS };
}

export async function analyzePage(input: OptimizeInput, deps: OptimizeDeps = {}): Promise<OptimizeResult> {
  const ai = deps.ai ?? defaultAiPort;
  const readPage = deps.readPage ?? readSitePage;
  const { site } = input;

  // 1. Lecture de la page (gratuite, limitée au domaine du site).
  const page = await readPage(input.url, site.domain, deps.now ? { now: deps.now } : {});

  const keyword = (input.keyword?.trim() || page.h1?.trim() || page.title.trim()).slice(0, MAX_KEYWORD_LENGTH).trim();
  if (!keyword) {
    throw new HttpError(400, "Indiquez le mot-clé cible : la page n'a ni titre H1 ni titre exploitable.");
  }
  const html = pageToEditorHtml(page);

  // 2. Notes (une erreur de calcul ne fait jamais échouer l'analyse).
  const scorer = deps.scoreContent === undefined ? getContentScorer() : deps.scoreContent;
  let scores: ContentScores | null = null;
  if (scorer) {
    try {
      scores = scorer({ html, brief: emptyBrief(keyword), keyword, title: page.title, siteDomain: site.domain });
    } catch {
      scores = null;
    }
  }

  // 3. Un seul appel IA.
  const request = buildOptimizeRequest({ keyword, profile: input.profile, site, page, scores });
  const result = await ai.aiComplete({
    usage: "optimize",
    system: request.system,
    user: request.user,
    effort: "medium",
    maxOutputTokens: request.maxOutputTokens,
    schemaName: "corrections_page",
    schema: pageSuggestionsAiSchema,
    siteId: site.id,
  });

  return {
    page,
    keyword,
    html,
    scores,
    suggestions: toPageSuggestions(result.data),
    costUsd: result.usage.costUsd,
    model: result.model,
  };
}
