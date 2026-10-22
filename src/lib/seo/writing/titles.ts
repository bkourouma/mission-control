/**
 * Titres et meta descriptions : un seul appel IA à sortie structurée (3 titres, 3 descriptions), puis contrôle de
 * longueur côté serveur. Aucun second appel pour corriger une longueur : les propositions conformes passent en tête.
 *
 * Le contenu du document et le titre actuel sont des DONNÉES, placées entre balises par `wrapUntrusted`.
 */
import type { AiSystemBlock } from "@/lib/seo/ai/types";
import { defaultAiPort, type AiPort } from "./ai-port";
import { profileBlock, rulesBlock, wrapUntrusted } from "./prompt-kit";
import {
  DESCRIPTION_LENGTH,
  PROPOSALS_COUNT,
  TITLE_LENGTH,
  htmlToText,
  titleProposalsAiSchema,
  toTitleDescriptionProposals,
  type LengthProposal,
  type SiteWritingProfile,
  type TitleDescriptionProposals,
} from "./types";

export interface TitlesInput {
  keyword: string;
  title?: string | null;
  content?: string | null;
  site: { id: string; name: string; domain: string };
  profile: SiteWritingProfile | null;
  documentId?: string | null;
}

/** Taille maximale du contenu transmis au modèle (caractères de texte brut). */
const MAX_CONTENT_CHARS = 6_000;
const MAX_OUTPUT_TOKENS = 1_500;

const TITLES_RULES =
  `Proposez ${PROPOSALS_COUNT} titres (balise title) et ${PROPOSALS_COUNT} meta descriptions pour la page décrite par l'utilisateur. ` +
  `Chaque titre fait de ${TITLE_LENGTH.min} à ${TITLE_LENGTH.max} caractères. ` +
  `Chaque description fait de ${DESCRIPTION_LENGTH.min} à ${DESCRIPTION_LENGTH.max} caractères. ` +
  "Le mot-clé cible figure dans chaque titre et dans le début de chaque description. " +
  "Chaque proposition contient une promesse claire pour le lecteur ; les descriptions se terminent par un appel à l'action discret. " +
  "Pas de guillemets superflus, pas de majuscules abusives, pas de chiffre ni de promesse inventés. " +
  "Les propositions sont différentes les unes des autres.";

export function buildTitlesRequest(input: TitlesInput): { system: AiSystemBlock[]; user: string } {
  const system: AiSystemBlock[] = [rulesBlock()];
  const profile = profileBlock(input.profile, input.site);
  if (profile) system.push(profile);
  system.push({ text: TITLES_RULES, stable: true });

  const parts: string[] = [`Mot-clé cible :\n${wrapUntrusted("mot-cle", input.keyword.trim())}`];
  const title = input.title?.trim();
  if (title) parts.push(`Titre actuel (à titre d'indication) :\n${wrapUntrusted("titre", title)}`);
  const text = htmlToText(input.content ?? "");
  if (text) parts.push(`Contenu de la page :\n${wrapUntrusted("contenu", text, MAX_CONTENT_CHARS)}`);
  return { system, user: parts.join("\n\n") };
}

/** Garde la première occurrence de chaque texte (comparaison sans casse), puis place les propositions conformes en tête (tri stable). */
function dedupeAndSort(items: LengthProposal[]): LengthProposal[] {
  const seen = new Set<string>();
  const unique = items.filter((item) => {
    const key = item.text.toLowerCase().replace(/\s+/g, " ");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return [...unique.filter((p) => p.status === "ok"), ...unique.filter((p) => p.status !== "ok")];
}

export async function proposeTitlesAndDescriptions(
  input: TitlesInput,
  deps: { ai?: AiPort; signal?: AbortSignal } = {},
): Promise<{ proposals: TitleDescriptionProposals; costUsd: number; model: string }> {
  const ai = deps.ai ?? defaultAiPort;
  const request = buildTitlesRequest(input);
  const result = await ai.aiComplete({
    usage: "titles",
    system: request.system,
    user: request.user,
    effort: "low",
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    schemaName: "titres_descriptions",
    schema: titleProposalsAiSchema,
    siteId: input.site.id,
    documentId: input.documentId ?? undefined,
    signal: deps.signal,
  });
  const raw = toTitleDescriptionProposals(result.data);
  return {
    proposals: { titles: dedupeAndSort(raw.titles), descriptions: dedupeAndSort(raw.descriptions) },
    costUsd: result.usage.costUsd,
    model: result.model,
  };
}
