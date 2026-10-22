/**
 * Commandes de l'assistant sur une sélection de texte : reformuler, développer, résumer, rédiger la suite,
 * répondre à une question. Aucun accès à la base : le contexte (fiche du site, brief, document) est injecté.
 *
 * Sécurité : la sélection, le contexte et la question sont des DONNÉES, placées entre balises par `wrapUntrusted`
 * dans le message utilisateur ; les blocs `system` sont stables et ne contiennent aucune valeur variable.
 */
import type { AiEffort, AiSystemBlock } from "@/lib/seo/ai/types";
import { defaultAiPort, type AiPort } from "./ai-port";
import { sanitizeEditorHtml } from "./editor-html";
import { profileBlock, rulesBlock, wrapUntrusted } from "./prompt-kit";
import { pumpAiStream, type SseContext } from "./sse-response";
import { MAX_CONTEXT_LENGTH, SELECTION_COMMANDS, toneLabel, type ContentBrief, type SelectionCommand, type SiteWritingProfile } from "./types";

export interface SelectionInput {
  command: SelectionCommand;
  selection: string;
  context?: string | null;
  question?: string | null;
  instruction?: string | null;
  keyword: string;
  site: { id: string; name: string; domain: string };
  profile: SiteWritingProfile | null;
  brief: ContentBrief | null;
  documentId: string;
}

export interface SelectionOutcome {
  html: string;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  model: string;
  truncated: boolean;
  aborted: boolean;
}

/** Consigne de chaque commande (stable, sans donnée de l'utilisateur). */
const COMMAND_INSTRUCTIONS: Record<SelectionCommand, string> = {
  rephrase:
    "Reformulez le passage sélectionné avec d'autres mots. Gardez exactement le même sens et les mêmes faits, et une longueur proche de l'original (à plus ou moins 20 %).",
  expand:
    "Développez le passage sélectionné : ajoutez des précisions et des exemples utiles au lecteur. N'inventez aucun chiffre, aucune source ni aucune citation.",
  summarize: "Résumez le passage sélectionné en gardant l'essentiel, pour environ le tiers de sa longueur.",
  continue:
    "Rédigez la suite du texte à partir du passage sélectionné, dans le même ton et le même style, en une ou deux sections. N'inventez aucun chiffre ni aucune source.",
  ask: "Répondez à la question de l'utilisateur à propos du passage sélectionné. Ne modifiez pas le texte : répondez seulement à la question.",
};

/** Part de la taille de la sélection (en jetons estimés) accordée à la réponse, selon la commande. */
const OUTPUT_RATIO: Record<SelectionCommand, number> = { rephrase: 1.5, expand: 3, summarize: 1, continue: 3, ask: 2 };
const MIN_OUTPUT_TOKENS = 800;
const MAX_OUTPUT_TOKENS = 6_000;
/** Marge fixe pour le raisonnement et la mise en forme. */
const OUTPUT_HEADROOM = 600;

const FORMAT_RULES =
  "Format de la réponse : HTML simple (balises h2, h3, p, ul, ol, li, strong, em, a uniquement) ou texte en paragraphes. " +
  "Pas de clôture de code, pas de préambule du type « Voici », pas de commentaire : écrivez seulement le texte proposé.";

function maxTokensFor(command: SelectionCommand, selection: string): number {
  const estimated = Math.ceil(selection.length / 3.5);
  const wanted = Math.ceil(estimated * OUTPUT_RATIO[command]) + OUTPUT_HEADROOM;
  return Math.min(MAX_OUTPUT_TOKENS, Math.max(MIN_OUTPUT_TOKENS, wanted));
}

function briefBlock(brief: ContentBrief | null): AiSystemBlock | null {
  if (!brief) return null;
  const terms = [...brief.terms]
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 15)
    .map((t) => t.term)
    .filter(Boolean);
  const lines = ["Brief du contenu :", `- Ton visé : ${toneLabel(brief.tone)}`, "- Mot-clé cible :", wrapUntrusted("brief", brief.keyword)];
  if (terms.length) lines.push("- Termes à privilégier quand c'est naturel :", wrapUntrusted("brief", terms.join("\n")));
  return { text: lines.join("\n"), stable: true };
}

export function buildSelectionRequest(input: SelectionInput): { system: AiSystemBlock[]; user: string; effort: AiEffort; maxOutputTokens: number } {
  const system: AiSystemBlock[] = [rulesBlock()];
  const profile = profileBlock(input.profile, input.site);
  if (profile) system.push(profile);
  const brief = briefBlock(input.brief);
  if (brief) system.push(brief);
  system.push({ text: FORMAT_RULES, stable: true });

  const parts: string[] = [COMMAND_INSTRUCTIONS[input.command]];
  const instruction = input.instruction?.trim();
  if (instruction) parts.push(`Consigne supplémentaire de l'utilisateur :\n${wrapUntrusted("consigne", instruction)}`);
  if (input.command === "ask") {
    parts.push(`Question de l'utilisateur :\n${wrapUntrusted("question", input.question?.trim() ?? "")}`);
  }
  parts.push(`Passage sélectionné :\n${wrapUntrusted("selection", input.selection)}`);
  const context = input.context?.trim();
  if (context) parts.push(`Texte autour de la sélection (contexte, à ne pas réécrire) :\n${wrapUntrusted("contexte", context, MAX_CONTEXT_LENGTH)}`);

  const effort = SELECTION_COMMANDS.find((c) => c.id === input.command)?.effort ?? "low";
  return { system, user: parts.join("\n\n"), effort, maxOutputTokens: maxTokensFor(input.command, input.selection) };
}

/**
 * Exécute une commande en flux : chaque fragment part au navigateur (`delta`), la sortie finale est nettoyée pour l'éditeur.
 * Annulation : le texte partiel est conservé, les coûts sont à 0 (déjà enregistrés par le client IA).
 * Toute autre erreur est relevée telle quelle.
 */
export async function streamSelectionCommand(ctx: SseContext, input: SelectionInput, deps: { ai?: AiPort } = {}): Promise<SelectionOutcome> {
  const ai = deps.ai ?? defaultAiPort;
  const request = buildSelectionRequest(input);
  const stream = ai.aiStream({
    usage: "command",
    system: request.system,
    user: request.user,
    effort: request.effort,
    maxOutputTokens: request.maxOutputTokens,
    siteId: input.site.id,
    documentId: input.documentId,
    signal: ctx.signal,
  });
  const pumped = await pumpAiStream(stream, ctx);
  if (pumped.error) throw pumped.error;
  if (pumped.aborted || !pumped.result) {
    return { html: sanitizeEditorHtml(pumped.text), costUsd: 0, inputTokens: 0, outputTokens: 0, model: "", truncated: false, aborted: true };
  }
  const { result } = pumped;
  return {
    html: sanitizeEditorHtml(result.text || pumped.text),
    costUsd: result.usage.costUsd,
    inputTokens: result.usage.inputTokens,
    outputTokens: result.usage.outputTokens,
    model: result.model,
    truncated: result.truncated,
    aborted: false,
  };
}
