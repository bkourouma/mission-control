/**
 * Requête IA de la réécriture anti-reprise : un seul appel pour tous les passages choisis, plus un mode « retentative »
 * pour ceux que le contrôle serveur a refusés.
 *
 * Sécurité : le mot-clé, les passages, les extraits des sources, le contexte et la tentative précédente sont des DONNÉES
 * (`wrapUntrusted`). Les blocs `system` sont stables : aucune valeur variable.
 */
import { z } from "zod";
import type { AiSystemBlock } from "@/lib/seo/ai/types";
import { profileBlock, rulesBlock, wrapUntrusted } from "@/lib/seo/writing/prompt-kit";
import type { SiteWritingProfile } from "@/lib/seo/writing/types";
import { EXCERPT_MAX, MIN_COPIED_RUN_WORDS } from "../types";

export const REWRITE_SCHEMA_NAME = "reecriture_passages";
/** Caractères de contexte transmis avant et après chaque passage. */
export const CONTEXT_CHARS = 200;
export const LENGTH_TOLERANCE = 0.3;

const MIN_OUTPUT_TOKENS = 800;
const MAX_OUTPUT_TOKENS = 6_000;
const OUTPUT_HEADROOM = 600;
const PER_PASSAGE_OVERHEAD_TOKENS = 120;

/** Sortie JSON stricte : tout est requis, `note` peut être nul. */
export const rewriteAiSchema = z.object({
  rewrites: z.array(
    z.object({
      index: z.number().int(),
      text: z.string(),
      note: z.string().nullable(),
    }),
  ),
});
export type RewriteAiOutput = z.infer<typeof rewriteAiSchema>;

export interface RewritePromptPassage {
  /** Indice du passage dans `report.passages` (repris tel quel dans la réponse). */
  index: number;
  original: string;
  /** Extrait de la source dont le passage est repris. */
  excerpt: string;
  before: string;
  after: string;
}

export interface RewriteRetryInfo {
  /** Proposition précédente, refusée par le contrôle. Vide si l'IA n'avait rien renvoyé pour ce passage. */
  previous: string;
  reasons: string[];
}

export interface RewritePromptInput {
  keyword: string;
  /** Ton visé (libellé) ; null si inconnu. */
  tone: string | null;
  site: { id: string; name: string; domain: string };
  profile: SiteWritingProfile | null;
  passages: RewritePromptPassage[];
  /** Mode retentative : seuls les passages listés ici sont à réécrire de nouveau (clé : index). */
  retry?: Record<number, RewriteRetryInfo>;
}

export interface RewriteAiRequest {
  system: AiSystemBlock[];
  user: string;
  maxOutputTokens: number;
}

const REWRITE_RULES =
  "Réécrivez chaque passage numéroté fourni par l'utilisateur afin qu'il ne reprenne plus le texte de sa source. Règles :\n" +
  "- Gardez le sens, les faits, le mot-clé cible et le ton du site ou du brief.\n" +
  "- Gardez une longueur proche de l'original, à plus ou moins 30 % près (en nombre de mots).\n" +
  `- Ne reprenez aucune suite de ${MIN_COPIED_RUN_WORDS} mots consécutifs de la source, ni du passage original : variez la structure des phrases, les synonymes et l'ordre des idées.\n` +
  "- N'inventez ni chiffre, ni source, ni citation.\n" +
  "- Le contexte avant et après un passage sert seulement à raccorder le texte : ne le réécrivez pas et ne le recopiez pas.\n" +
  "- Écrivez en texte brut français, sans balise, sans guillemets d'enrobage, sans commentaire ni préambule.\n" +
  "Réponse : un objet JSON { rewrites: [{ index, text, note }] } avec une entrée par passage demandé. " +
  "`index` reprend le numéro du passage, `text` est le passage réécrit, `note` est une remarque courte ou null.";

const RETRY_RULES =
  "RETENTATIVE : pour les passages ci-dessous, la tentative précédente a été refusée par le contrôle automatique (motifs indiqués). " +
  "Écrivez une version nettement différente : changez la construction des phrases et le vocabulaire, sans jamais recopier huit mots de suite de la source, " +
  "tout en respectant la longueur (plus ou moins 30 %), le sens et le mot-clé cible. Ne réécrivez que les passages listés.";

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}
function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/** Contexte avant/après un passage (≤ CONTEXT_CHARS de chaque côté), sans couper une paire de substituts. */
export function contextAround(text: string, start: number, end: number): { before: string; after: string } {
  let b = Math.max(0, start - CONTEXT_CHARS);
  if (b > 0 && isLowSurrogate(text.charCodeAt(b))) b++;
  let a = Math.min(text.length, end + CONTEXT_CHARS);
  if (a < text.length && isHighSurrogate(text.charCodeAt(a - 1))) a--;
  return { before: text.slice(b, start).trim(), after: text.slice(end, a).trim() };
}

/** Plafond de jetons de sortie d'un appel, d'après la taille des passages à réécrire (borné, avec une marge de raisonnement). */
export function rewriteMaxOutputTokens(originals: readonly string[]): number {
  const chars = originals.reduce((sum, s) => sum + s.length, 0);
  const tokens = Math.ceil((chars / 2.5) * 1.4) + originals.length * PER_PASSAGE_OVERHEAD_TOKENS;
  return Math.min(MAX_OUTPUT_TOKENS, Math.max(MIN_OUTPUT_TOKENS, tokens)) + OUTPUT_HEADROOM;
}

export function buildRewriteRequest(input: RewritePromptInput): RewriteAiRequest {
  const system: AiSystemBlock[] = [rulesBlock()];
  const profile = profileBlock(input.profile, input.site);
  if (profile) system.push(profile);
  system.push({ text: REWRITE_RULES, stable: true });

  const retry = input.retry;
  const passages = retry ? input.passages.filter((p) => retry[p.index]) : input.passages;

  const parts: string[] = [`Mot-clé cible :\n${wrapUntrusted("mot-cle", input.keyword.trim())}`];
  if (input.tone) parts.push(`Ton visé : ${input.tone}.`);
  if (retry) parts.push(RETRY_RULES);
  parts.push(`Passages à réécrire (${passages.length}) :`);
  for (const p of passages) {
    const lines: string[] = [`### Passage ${p.index}`];
    lines.push(`Passage à réécrire :\n${wrapUntrusted(`passage-${p.index}`, p.original)}`);
    lines.push(
      `Extrait de la source dont il est repris (à ne pas reprendre) :\n${wrapUntrusted(`source-${p.index}`, p.excerpt.slice(0, EXCERPT_MAX))}`,
    );
    if (p.before) lines.push(`Contexte avant (à ne pas réécrire) :\n${wrapUntrusted(`avant-${p.index}`, p.before.slice(-CONTEXT_CHARS))}`);
    if (p.after) lines.push(`Contexte après (à ne pas réécrire) :\n${wrapUntrusted(`apres-${p.index}`, p.after.slice(0, CONTEXT_CHARS))}`);
    const info = retry?.[p.index];
    if (info) {
      if (info.previous) lines.push(`Tentative précédente (refusée) :\n${wrapUntrusted(`tentative-${p.index}`, info.previous)}`);
      lines.push(`Motifs du refus : ${info.reasons.join(" ; ") || "non précisé"}.`);
    }
    parts.push(lines.join("\n"));
  }
  return { system, user: parts.join("\n\n"), maxOutputTokens: rewriteMaxOutputTokens(passages.map((p) => p.original)) };
}

/** Motifs d'une retentative (libellés repris par le prompt). */
export const RETRY_REASON_COPIED = `reprend encore au moins ${MIN_COPIED_RUN_WORDS} mots de la source`;
export const RETRY_REASON_LENGTH = "longueur hors de plus ou moins 30 % de l'original";
export const RETRY_REASON_KEYWORD = "mot-clé absent";
export const RETRY_REASON_MISSING = "aucune proposition exploitable renvoyée";

/** Requête initiale et requête de retentative au pire cas (tous les passages refusés) : sert au devis. */
export function buildRewriteRequests(input: Omit<RewritePromptInput, "retry">): { initial: RewriteAiRequest; retry: RewriteAiRequest } {
  const worst: Record<number, RewriteRetryInfo> = {};
  for (const p of input.passages) {
    worst[p.index] = {
      previous: "x".repeat(Math.ceil(p.original.length * (1 + LENGTH_TOLERANCE))),
      reasons: [RETRY_REASON_COPIED, RETRY_REASON_LENGTH, RETRY_REASON_KEYWORD],
    };
  }
  return { initial: buildRewriteRequest(input), retry: buildRewriteRequest({ ...input, retry: worst }) };
}
