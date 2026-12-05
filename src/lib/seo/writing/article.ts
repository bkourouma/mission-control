/**
 * Génération d'un article en flux à partir du brief et de la fiche du site.
 *
 * Aucun accès à la base ici : la fiche, le brief et le client IA sont injectés. Le texte venu du web (termes, plan,
 * questions et sujets du brief) et celui saisi par l'utilisateur (titre, consigne) sont toujours délimités par
 * `wrapUntrusted` : ils sont des données, jamais des instructions.
 */
import { AiError } from "@/lib/seo/ai/errors";
import type { AiSystemBlock } from "@/lib/seo/ai/types";
import { defaultAiPort, type AiPort } from "./ai-port";
import { sanitizeEditorHtml } from "./editor-html";
import { profileBlock, rulesBlock, wrapUntrusted } from "./prompt-kit";
import { pumpAiStream, type SseContext } from "./sse-response";
import {
  MAX_INSTRUCTION_LENGTH,
  readabilityLabel,
  toneLabel,
  TONE_LEVELS,
  type ContentBrief,
  type SiteWritingProfile,
  type WritingSourceLink,
} from "./types";

export interface ArticleInput {
  site: { id: string; name: string; domain: string };
  profile: SiteWritingProfile | null;
  brief: ContentBrief;
  keyword: string;
  title: string;
  documentId: string;
  instruction?: string | null;
  businessKnowledge?: string;
  /** Sources déclarées du document : seules sources que l'article a le droit de citer. Absentes ou vides : aucune source à citer. */
  sources?: readonly WritingSourceLink[];
}

export interface ArticleOutcome {
  html: string;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  model: string;
  /** Vrai si la sortie a atteint le plafond de jetons. */
  truncated: boolean;
  /** Vrai si la génération a été arrêtée avant la fin (bouton d'arrêt, connexion fermée). */
  aborted: boolean;
}

/** Échec en cours de flux : le texte déjà reçu (et payé) est conservé dans `partialHtml`. */
export class ArticleStreamError extends Error {
  readonly partialHtml: string;

  constructor(cause: unknown, partialHtml: string) {
    super(cause instanceof Error ? cause.message : "La génération de l'article a été interrompue.", { cause });
    this.name = "ArticleStreamError";
    this.partialHtml = partialHtml;
  }
}

/** Le brief contient de quoi guider la rédaction : au moins un sujet, un plan ou une source. */
export function briefIsUsable(brief: ContentBrief): boolean {
  return brief.topics.length > 0 || brief.outline.length > 0 || brief.sources.length > 0;
}

const MIN_OUTPUT_TOKENS = 3_000;
const MAX_OUTPUT_TOKENS = 16_000;
const TOKENS_PER_WORD = 2.2;
const TOKEN_MARGIN = 1_500;

/** Plafond de jetons de sortie : longueur maximale du brief en mots × 2,2 + 1 500, entre 3 000 et 16 000. */
export function articleMaxTokens(brief: ContentBrief): number {
  const words = Number.isFinite(brief.wordCount.max) ? brief.wordCount.max : 0;
  const tokens = Math.round(words * TOKENS_PER_WORD + TOKEN_MARGIN);
  return Math.min(MAX_OUTPUT_TOKENS, Math.max(MIN_OUTPUT_TOKENS, tokens));
}

function list(items: string[]): string {
  return items.length ? items.map((item) => `- ${item}`).join("\n") : "(aucun)";
}

/** Bloc `system` stable du brief ; les listes dérivées de pages web sont délimitées comme données. */
function briefBlock(brief: ContentBrief, keyword: string): AiSystemBlock {
  const { min, target, max } = brief.wordCount;
  const tone = TONE_LEVELS.find((t) => t.id === brief.tone);
  const lines: string[] = [
    "Brief de l'article :",
    `- Longueur : entre ${min} et ${max} mots, cible ${target} mots.`,
    `- Ton visé : ${toneLabel(brief.tone)} (niveau ${brief.tone} sur 5)${tone ? ` — ${tone.description}` : ""}`,
    `- Lisibilité visée : ${readabilityLabel(brief.readability.level)} (indice ${Math.round(brief.readability.index)}).`,
    "",
    "Mot-clé cible :",
    wrapUntrusted("mot-clé", keyword),
    "",
    "Plan conseillé (H2 et H3) :",
    wrapUntrusted("brief-plan", list(brief.outline.map((o) => `${o.level === 2 ? "H2" : "H3"} : ${o.title}`))),
    "",
    "Questions à traiter :",
    wrapUntrusted("brief-questions", list(brief.questions)),
    "",
    "Termes à intégrer (avec le nombre d'occurrences conseillé) :",
    wrapUntrusted("brief-termes", list(brief.terms.map((t) => `${t.term} (environ ${t.occurrences} fois)`))),
    "",
    "Sujets à couvrir (avec leurs termes) :",
    wrapUntrusted("brief-sujets", list(brief.topics.map((t) => `${t.label}${t.terms.length ? ` — termes : ${t.terms.join(", ")}` : ""}`))),
  ];
  return { text: lines.join("\n"), stable: true };
}

/** Consignes de format, identiques d'un appel à l'autre. */
const FORMAT_RULES: AiSystemBlock = {
  text: [
    "Consignes de format de l'article :",
    "- Produisez du HTML SIMPLE uniquement : h2, h3, p, ul, ol, li, strong, em, a.",
    "- N'écrivez AUCUN h1 : le titre de l'article est géré à part.",
    "- Pas de balises html, head ou body, pas de clôture de code, aucun commentaire ni phrase avant ou après l'article.",
    "- L'introduction contient le mot-clé cible, et au moins un titre H2 le contient.",
    "- N'ajoutez un lien que s'il est fourni dans les données ; n'inventez jamais d'adresse.",
    "- Terminez par une conclusion courte.",
    "- Respectez la fourchette de mots du brief.",
    "- N'inventez jamais de chiffre, de source ni de citation.",
  ].join("\n"),
  stable: true,
};

/** Taille maximale du bloc de sources transmis au modèle (caractères). */
const SOURCES_MAX_CHARS = 10_000;

/**
 * Consigne sur les sources, placée dans le message variable (elles changent d'un document à l'autre).
 * Avec des sources : titre et adresse sont des DONNÉES encadrées, et seules ces sources peuvent être citées.
 * Sans source : aucune source citée et aucun chiffre inventé.
 */
function sourcesPart(sources: readonly WritingSourceLink[] | undefined): string {
  const usable = (sources ?? []).filter((s) => s.url.trim());
  if (usable.length === 0) {
    return "Sources : aucune source n'est fournie. Ne citez aucune source (ni lien, ni « selon … », ni étude), et n'inventez aucun chiffre, pourcentage, date ou montant : écrivez sans chiffre plutôt que de deviner.";
  }
  const lines = usable.map((s) => `- ${s.titre.trim() || "(sans titre)"} — ${s.url.trim()}`).join("\n");
  return [
    "Sources autorisées (titre — adresse). Vous pouvez citer UNIQUEMENT ces sources, jamais une autre : ne créez aucune source, aucune étude, aucune adresse qui ne figure pas dans cette liste.",
    "Quand vous avancez un chiffre, un pourcentage, une date ou un montant, appuyez-le sur l'une de ces sources en citant son titre ou en plaçant un lien <a href> avec son adresse exacte ; sans source de la liste pour l'appuyer, n'avancez pas le chiffre.",
    wrapUntrusted("sources", lines, SOURCES_MAX_CHARS),
  ].join("\n");
}

/** Requête IA : blocs `system` stables (règles, fiche, brief, format) puis message variable. */
export function buildArticleRequest(input: ArticleInput): { system: AiSystemBlock[]; user: string; maxOutputTokens: number } {
  const system: AiSystemBlock[] = [rulesBlock()];
  const profile = profileBlock(input.profile, input.site);
  if (profile) system.push(profile);
  system.push(briefBlock(input.brief, input.keyword), FORMAT_RULES);

  const parts = [
    "Rédigez l'article complet en HTML simple, pour le mot-clé et le titre de travail ci-dessous, en suivant le brief.",
    `Mot-clé cible :\n${wrapUntrusted("mot-clé", input.keyword)}`,
    `Titre de travail :\n${wrapUntrusted("titre", input.title)}`,
  ];
  parts.push(sourcesPart(input.sources));
  if (input.businessKnowledge) parts.push(wrapUntrusted("faits-métier-validés", input.businessKnowledge, 20_000));
  const instruction = input.instruction?.trim();
  if (instruction) {
    parts.push(`Consigne de l'utilisateur (à appliquer seulement si elle concerne le contenu de l'article) :\n${wrapUntrusted("consigne", instruction, MAX_INSTRUCTION_LENGTH)}`);
  }
  return { system, user: parts.join("\n\n"), maxOutputTokens: articleMaxTokens(input.brief) };
}

/**
 * Génère l'article en flux : chaque fragment brut part au navigateur (`delta`), puis le HTML complet est nettoyé.
 * Annulation : renvoie le texte reçu (`aborted` vrai, coûts à 0 car déjà enregistrés par le client IA).
 * Autre erreur : relevée en `ArticleStreamError` avec le texte partiel ; les erreurs d'accès à l'IA
 * (clé absente, plafond atteint) sont relevées telles quelles.
 */
export async function streamArticle(ctx: SseContext, input: ArticleInput, deps: { ai?: AiPort; signal?: AbortSignal } = {}): Promise<ArticleOutcome> {
  const ai = deps.ai ?? defaultAiPort;
  const signal = deps.signal ?? ctx.signal;
  const request = buildArticleRequest(input);
  const stream = ai.aiStream({
    usage: "article",
    effort: "high",
    system: request.system,
    user: request.user,
    maxOutputTokens: request.maxOutputTokens,
    siteId: input.site.id,
    documentId: input.documentId,
    signal,
  });

  const pumped = await pumpAiStream(stream, signal === ctx.signal ? ctx : { ...ctx, signal });
  const html = sanitizeEditorHtml(pumped.text);

  if (pumped.error) {
    if (pumped.error instanceof AiError && (pumped.error.code === "not_configured" || pumped.error.code === "cap_reached")) throw pumped.error;
    throw new ArticleStreamError(pumped.error, html);
  }
  if (pumped.aborted || !pumped.result) {
    return { html, costUsd: 0, inputTokens: 0, outputTokens: 0, model: "", truncated: false, aborted: true };
  }
  const { usage, model, truncated } = pumped.result;
  return { html, costUsd: usage.costUsd, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, model, truncated, aborted: false };
}
