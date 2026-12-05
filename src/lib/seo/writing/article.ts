/**
 * Génération d'un article en flux à partir du brief et de la fiche du site.
 *
 * Aucun accès à la base ici : la fiche, le brief et le client IA sont injectés. Le texte venu du web (termes, plan,
 * questions et sujets du brief) et celui saisi par l'utilisateur (titre, consigne) sont toujours délimités par
 * `wrapUntrusted` : ils sont des données, jamais des instructions.
 */
import { roundUsd } from "@/lib/dataforseo/config";
import { AiError } from "@/lib/seo/ai/errors";
import { callInputChars, estimateMaxCostUsd } from "@/lib/seo/ai/pricing";
import type { AiSystemBlock } from "@/lib/seo/ai/types";
import { defaultAiPort, type AiPort } from "./ai-port";
import { sanitizeEditorHtml } from "./editor-html";
import { profileBlock, rulesBlock, wrapUntrusted } from "./prompt-kit";
import { pumpAiStream, type SseContext } from "./sse-response";
import {
  countWordsInHtml,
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
  /** Coût total enregistré, relance comprise. */
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  model: string;
  /** Vrai si la sortie a atteint le plafond de jetons. */
  truncated: boolean;
  /** Vrai si la génération a été arrêtée avant la fin (bouton d'arrêt, connexion fermée). */
  aborted: boolean;
  /** Vrai si le flux s'est terminé sans aucun mot d'article (après la relance éventuelle) : ce n'est jamais un succès. */
  empty: boolean;
  /** Nombre d'appels payants effectués (2 quand la relance automatique a eu lieu). */
  attempts: number;
  /** Motif de fin du dernier appel (`stop`, `length`…), nul s'il est inconnu. */
  finishReason: string | null;
  /** Motif de fin de la PREMIÈRE tentative (nul s'il est inconnu) : dit si le raisonnement a épuisé la limite. */
  firstFinishReason: string | null;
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

/**
 * Budget du TEXTE VISIBLE de l'article : longueur maximale du brief en mots × 2,2 + 1 500, entre 3 000 et 16 000.
 * Le raisonnement du modèle s'ajoute par-dessus (voir `articleTokenBudget`).
 */
export function articleMaxTokens(brief: ContentBrief): number {
  const words = Number.isFinite(brief.wordCount.max) ? brief.wordCount.max : 0;
  const tokens = Math.round(words * TOKENS_PER_WORD + TOKEN_MARGIN);
  return Math.min(MAX_OUTPUT_TOKENS, Math.max(MIN_OUTPUT_TOKENS, tokens));
}

/** Marge de jetons ajoutée à la limite pour le raisonnement (part du texte visible, et ses bornes). */
const REASONING_SHARE = 0.25;
const MIN_REASONING_TOKENS = 1_024;
const MAX_REASONING_TOKENS = 4_000;

export interface ArticleTokenBudget {
  /** Jetons réservés au texte visible. */
  visible: number;
  /** Marge ajoutée à la limite pour le raisonnement de cette tentative (jetons). */
  reasoningMargin: number;
  /**
   * Réglage du raisonnement de cette tentative, adapté ensuite par le client IA à ce que le modèle accepte (`ai/reasoning.ts`) :
   * `"off"` = coupé si le modèle le permet, sinon son effort le plus bas ; `"lowest"` = actif, à l'effort le plus bas.
   */
  reasoning: "off" | "lowest";
  /** `max_tokens` envoyé : texte visible + marge de raisonnement. C'est aussi lui qui sert au contrôle du plafond et au devis. */
  total: number;
}

/**
 * Budget de jetons d'une tentative de génération.
 *
 * Chez OpenRouter, les jetons de raisonnement comptent dans `max_tokens` (et sont facturés même avec `exclude: true`) ; le
 * modèle par défaut ne sait pas borner son raisonnement en jetons et raisonne à « high » si on ne lui dit rien : il épuisait la
 * limite avant d'avoir fini l'article (ou avant d'écrire un seul mot). D'où :
 * - première tentative : raisonnement COUPÉ quand le modèle le permet (sinon son effort le plus bas) ; la marge (25 % du texte
 *   visible, entre 1 024 et 4 000 jetons) reste ajoutée à la limite, pour un modèle qui ne peut pas couper son raisonnement ;
 * - relance (`retry`, seulement si la première n'a renvoyé aucun texte) : un réglage DIFFÉRENT, le raisonnement actif au plus bas
 *   niveau (au cas où le fournisseur aurait mal pris la coupure), avec une marge doublée. Pour un modèle qui ne peut pas couper son
 *   raisonnement, l'effort reste le plus bas et seule la marge double.
 * Le texte visible garde toujours tout son budget. Le devis (`quoteArticle`) compte chaque tentative avec sa propre limite.
 */
export function articleTokenBudget(brief: ContentBrief, attempt: "first" | "retry" = "first"): ArticleTokenBudget {
  const visible = articleMaxTokens(brief);
  const margin = Math.min(MAX_REASONING_TOKENS, Math.max(MIN_REASONING_TOKENS, Math.round(visible * REASONING_SHARE)));
  const reasoningMargin = attempt === "first" ? margin : 2 * margin;
  return { visible, reasoningMargin, reasoning: attempt === "first" ? "off" : "lowest", total: visible + reasoningMargin };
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

/**
 * Requête IA : blocs `system` stables (règles, fiche, brief, format) puis message variable.
 * `maxOutputTokens` est la limite totale de la première tentative (texte visible + marge de raisonnement), `reasoning` son réglage.
 */
export function buildArticleRequest(input: ArticleInput): { system: AiSystemBlock[]; user: string; maxOutputTokens: number; reasoning: "off" | "lowest" } {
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
  const budget = articleTokenBudget(input.brief, "first");
  return { system, user: parts.join("\n\n"), maxOutputTokens: budget.total, reasoning: budget.reasoning };
}

export interface ArticleQuote {
  model: string;
  /** Coût maximal estimé de la première tentative (celui que vérifie le contrôle du plafond avant l'appel). */
  firstAttemptMaxCostUsd: number;
  /** Coût maximal estimé de la génération, relance automatique comprise (au plus deux appels). */
  maxCostUsd: number;
  /** Limite totale de jetons de sortie de la première tentative (texte visible + marge de raisonnement). */
  maxOutputTokens: number;
}

/**
 * Devis d'une génération, SANS appel : même estimation que le contrôle du plafond du client IA (entrée au prix plein,
 * sortie à la limite, tarif du modèle d'après `pricing.ts`), pour la première tentative et pour la relance éventuelle
 * (chacune avec sa propre limite : la relance a une marge de raisonnement doublée).
 */
export function quoteArticle(input: ArticleInput, model: string): ArticleQuote {
  const request = buildArticleRequest(input);
  const inputChars = callInputChars(request);
  const first = articleTokenBudget(input.brief, "first");
  const retry = articleTokenBudget(input.brief, "retry");
  const firstAttemptMaxCostUsd = estimateMaxCostUsd(model, { inputChars, maxOutputTokens: first.total });
  const retryMaxCostUsd = estimateMaxCostUsd(model, { inputChars, maxOutputTokens: retry.total });
  return { model, firstAttemptMaxCostUsd, maxCostUsd: roundUsd(firstAttemptMaxCostUsd + retryMaxCostUsd), maxOutputTokens: first.total };
}

/** Montant lisible dans un message serveur : « 0,0055 $ ». */
function usd(value: number): string {
  return `${(Number.isFinite(value) ? Math.max(0, value) : 0).toFixed(4).replace(".", ",")} $`;
}

/**
 * Erreur à renvoyer quand la génération n'a produit aucun mot (`outcome.empty`) : message français qui dit ce qui s'est
 * passé, ce qui a été conservé (rien : aucune version, document en brouillon), le coût déjà facturé, et quoi faire.
 * Code `invalid_output` (502) : le fournisseur a répondu, mais sans contenu exploitable.
 */
export function emptyArticleError(outcome: Pick<ArticleOutcome, "attempts" | "finishReason" | "costUsd"> & { firstFinishReason?: string | null }): AiError {
  const kept = `Aucune version n'a été créée et le document est resté en brouillon (coût déjà facturé : ${usd(outcome.costUsd)}).`;
  // Le raisonnement n'est mis en cause que si la PREMIÈRE tentative s'est arrêtée sur la limite de longueur.
  const first = outcome.firstFinishReason !== undefined ? outcome.firstFinishReason : outcome.finishReason;
  const message =
    first === "length"
      ? `L'IA n'a produit aucun texte : elle a atteint sa limite de longueur avant d'écrire l'article (le raisonnement du modèle compte dans cette limite)${outcome.attempts > 1 ? ", même après une relance automatique avec plus de place pour le raisonnement" : ""}. ${kept} Réessayez dans quelques minutes ; si cela se reproduit, réduisez la longueur maximale du brief puis relancez.`
      : `L'IA n'a renvoyé aucun texte${outcome.attempts > 1 ? ", même après une relance automatique" : ""}. ${kept} Relancez la génération dans quelques minutes ; si cela se reproduit, vérifiez le brief (plan, sujets) avant de réessayer.`;
  return new AiError("invalid_output", message, { costUsd: outcome.costUsd });
}

const isAccessError = (err: unknown): err is AiError => err instanceof AiError && (err.code === "not_configured" || err.code === "cap_reached");

/** Plafond atteint au moment de la relance : le message dit pourquoi une relance était nécessaire. */
function retryCapError(err: AiError, firstCostUsd: number, firstFinishReason: string | null): AiError {
  if (err.code !== "cap_reached") return err;
  const why =
    firstFinishReason === "length"
      ? `La première tentative n'a produit aucun texte (limite de longueur atteinte avant d'écrire, raisonnement du modèle compris, ${usd(firstCostUsd)} facturés)`
      : `La première tentative n'a produit aucun texte (l'IA n'a renvoyé aucun texte, ${usd(firstCostUsd)} facturés)`;
  return new AiError("cap_reached", `${why} et la relance automatique n'a pas été lancée : ${err.message}`);
}

/** Le HTML nettoyé contient au moins un mot d'article. */
function hasWords(html: string): boolean {
  return countWordsInHtml(html) > 0;
}

/**
 * Génère l'article en flux : chaque fragment brut part au navigateur (`delta`), puis le HTML complet est nettoyé.
 *
 * - Première tentative : raisonnement coupé quand le modèle le permet, sinon au plus bas, marge ajoutée à la limite
 *   (voir `articleTokenBudget`).
 * - Relance automatique UNIQUE quand la première se termine sans erreur ni annulation mais sans aucun texte, quel que soit
 *   le motif de fin (`length` : la limite a été atteinte avant d'écrire ; autre ou absent : flux terminé vide, cause inconnue) :
 *   réglage différent (raisonnement actif au plus bas niveau, marge doublée). Elle repasse par le contrôle du plafond du client IA, et les deux coûts sont
 *   enregistrés (chaque appel par le client IA) et additionnés dans le bilan. Jamais de relance après une annulation ou
 *   une erreur de flux.
 * - Sans aucun mot à la fin : `empty` vrai (aucun succès à annoncer ; voir `emptyArticleError`).
 * - Annulation : renvoie le texte reçu (`aborted` vrai ; coût des seuls appels terminés, les autres sont déjà enregistrés par le client IA).
 * - Autre erreur : relevée en `ArticleStreamError` avec le texte partiel ; les erreurs d'accès à l'IA
 *   (clé absente, plafond atteint) sont relevées telles quelles.
 */
export async function streamArticle(ctx: SseContext, input: ArticleInput, deps: { ai?: AiPort; signal?: AbortSignal } = {}): Promise<ArticleOutcome> {
  const ai = deps.ai ?? defaultAiPort;
  const signal = deps.signal ?? ctx.signal;
  const sse = signal === ctx.signal ? ctx : { ...ctx, signal };
  const request = buildArticleRequest(input);

  const attempt = (kind: "first" | "retry") => {
    const budget = articleTokenBudget(input.brief, kind);
    const stream = ai.aiStream({
      usage: "article",
      // Ignoré quand `reasoning` est donné ; garde un repli raisonnable pour un port qui ne le connaîtrait pas.
      effort: "low",
      reasoning: budget.reasoning,
      system: request.system,
      user: request.user,
      maxOutputTokens: budget.total,
      siteId: input.site.id,
      documentId: input.documentId,
      signal,
    });
    return pumpAiStream(stream, sse);
  };

  const spent = { costUsd: 0, inputTokens: 0, outputTokens: 0 };
  const add = (usage: { costUsd: number; inputTokens: number; outputTokens: number }) => {
    spent.costUsd += usage.costUsd;
    spent.inputTokens += usage.inputTokens;
    spent.outputTokens += usage.outputTokens;
  };
  const total = () => ({ ...spent, costUsd: Math.round(spent.costUsd * 1e6) / 1e6 });

  let attempts = 1;
  let pumped = await attempt("first");
  let html = sanitizeEditorHtml(pumped.text);
  if (pumped.error) {
    if (isAccessError(pumped.error)) throw pumped.error;
    throw new ArticleStreamError(pumped.error, html);
  }
  if (pumped.aborted || !pumped.result) {
    return {
      html,
      costUsd: 0,
      inputTokens: 0,
      outputTokens: 0,
      model: "",
      truncated: false,
      aborted: true,
      empty: !hasWords(html),
      attempts,
      finishReason: null,
      firstFinishReason: null,
    };
  }
  add(pumped.result.usage);
  const firstFinishReason = finishOf(pumped.result);

  // Rien du tout, quel que soit le motif de fin : une sortie vide n'est jamais utile. Une seule relance, avec un autre réglage.
  if (pumped.text.trim() === "") {
    const firstCost = total().costUsd;
    attempts = 2;
    try {
      pumped = await attempt("retry");
    } catch (err) {
      // Port qui refuse l'appel avant tout flux (plafond, clé absente).
      throw err instanceof AiError ? retryCapError(err, firstCost, firstFinishReason) : err;
    }
    html = sanitizeEditorHtml(pumped.text);
    if (pumped.error) {
      if (isAccessError(pumped.error)) throw retryCapError(pumped.error, firstCost, firstFinishReason);
      throw new ArticleStreamError(pumped.error, html);
    }
    if (pumped.aborted || !pumped.result) {
      return { html, ...total(), model: "", truncated: false, aborted: true, empty: !hasWords(html), attempts, finishReason: null, firstFinishReason };
    }
    add(pumped.result.usage);
  }

  const { model, truncated } = pumped.result;
  return { html, ...total(), model, truncated, aborted: false, empty: !hasWords(html), attempts, finishReason: finishOf(pumped.result), firstFinishReason };
}

/** Motif de fin d'un appel : celui du fournisseur, sinon `length` si la sortie est marquée tronquée, sinon nul. */
function finishOf(result: { finishReason?: string | null; truncated: boolean }): string | null {
  return result.finishReason ?? (result.truncated ? "length" : null);
}
