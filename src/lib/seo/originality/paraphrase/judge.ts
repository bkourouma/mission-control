/**
 * Jugement des reformulations par IA : les paires présélectionnées (phrase du texte <-> phrase d'une source) sont
 * soumises au modèle par lots de PARAPHRASE_BATCH_SIZE, un appel JSON structuré par lot (1 ou 2 appels au plus).
 *
 * Les phrases (texte du document et pages concurrentes) sont des DONNÉES non fiables : chacune est placée dans sa
 * propre balise par `wrapUntrusted`. Aucun texte n'est journalisé. Cette fonction ne lève jamais d'exception :
 * la première erreur est renvoyée dans `error` et les jugements déjà obtenus sont conservés.
 */
import { z } from "zod";
import { AiError } from "@/lib/seo/ai/errors";
import type { AiSystemBlock } from "@/lib/seo/ai/types";
import { defaultAiPort, type AiPort } from "@/lib/seo/writing/ai-port";
import { rulesBlock, wrapUntrusted } from "@/lib/seo/writing/prompt-kit";
import { PARAPHRASE_USAGE } from "../types";
import { MAX_SENTENCE_CHARS, PARAPHRASE_BATCH_SIZE, type CandidatePair, type JudgeResult, type ParaphraseJudgment } from "./types";

/** Plafond de jetons de sortie d'un appel (15 jugements courts, raisonnement compris). */
export const PARAPHRASE_JUDGE_MAX_OUTPUT_TOKENS = 1_500;
export const PARAPHRASE_SCHEMA_NAME = "jugements_reformulations";

/** Sortie structurée du modèle. Schéma STRICT : tout est requis. */
export const paraphraseJudgeSchema = z.object({
  judgments: z.array(
    z.object({
      id: z.number().int(),
      verdict: z.enum(["paraphrase", "distinct"]),
      confidence: z.number().int().min(0).max(100),
    }),
  ),
});
export type ParaphraseJudgeOutput = z.infer<typeof paraphraseJudgeSchema>;

const JUDGE_RULES =
  "Pour chaque numéro de paire, comparez la phrase du texte à la phrase de la source et dites si la première est une reformulation de la seconde. " +
  "Une REFORMULATION : la phrase du texte dit la même chose que la phrase de la source (mêmes informations, même enchaînement d'idées) avec d'autres mots. " +
  "Deux phrases qui traitent le même sujet mais disent des choses différentes, une banalité, une définition courante ou une phrase imposée par le sujet sont « distinct ». " +
  "En cas de doute, répondez « distinct » avec une confiance basse. " +
  "La confiance (de 0 à 100) est celle du verdict que vous rendez. " +
  "Renvoyez un jugement pour chaque numéro de paire, avec le numéro, le verdict (« paraphrase » ou « distinct ») et la confiance.";

/** Blocs `system` : identiques d'un appel à l'autre (cache du fournisseur). */
export function buildJudgeSystem(): AiSystemBlock[] {
  return [rulesBlock(), { text: JUDGE_RULES, stable: true }];
}

/** Bloc d'une paire dans le message `user` (phrases bornées à MAX_SENTENCE_CHARS, balises distinctes). */
export function buildPairBlock(id: number, textSentence: string, sourceSentence: string): string {
  return (
    `Paire ${id}\nPhrase du texte :\n${wrapUntrusted(`texte-${id}`, textSentence, MAX_SENTENCE_CHARS)}\n` +
    `Phrase de la source :\n${wrapUntrusted(`source-${id}`, sourceSentence, MAX_SENTENCE_CHARS)}`
  );
}

export function buildJudgeUser(pairs: readonly CandidatePair[]): string {
  return `Jugez les paires suivantes.\n\n${pairs.map((p) => buildPairBlock(p.id, p.text, p.sourceText)).join("\n\n")}`;
}

export interface JudgeDeps {
  ai?: AiPort;
  siteId: string;
  documentId?: string;
  signal?: AbortSignal;
}

export async function judgePairs(pairs: CandidatePair[], deps: JudgeDeps): Promise<JudgeResult> {
  const ai = deps.ai ?? defaultAiPort;
  const judgments: ParaphraseJudgment[] = [];
  const seen = new Set<number>();
  let costUsd = 0;
  let calls = 0;
  let error: unknown | null = null;

  for (let i = 0; i < pairs.length; i += PARAPHRASE_BATCH_SIZE) {
    if (deps.signal?.aborted) {
      error = new AiError("aborted", "L'analyse a été annulée.");
      break;
    }
    const batch = pairs.slice(i, i + PARAPHRASE_BATCH_SIZE);
    const ids = new Set(batch.map((p) => p.id));
    try {
      calls += 1;
      const result = await ai.aiComplete({
        usage: PARAPHRASE_USAGE,
        system: buildJudgeSystem(),
        user: buildJudgeUser(batch),
        effort: "low",
        maxOutputTokens: PARAPHRASE_JUDGE_MAX_OUTPUT_TOKENS,
        schemaName: PARAPHRASE_SCHEMA_NAME,
        schema: paraphraseJudgeSchema,
        siteId: deps.siteId,
        documentId: deps.documentId,
        signal: deps.signal,
      });
      costUsd += result.usage.costUsd;
      for (const j of result.data.judgments) {
        if (!ids.has(j.id) || seen.has(j.id)) continue;
        seen.add(j.id);
        const confidence = Math.min(100, Math.max(0, Math.round(Number(j.confidence) || 0)));
        judgments.push({ id: j.id, verdict: j.verdict === "paraphrase" ? "paraphrase" : "distinct", confidence });
      }
    } catch (err) {
      // Un appel en échec peut avoir été facturé : on le compte s'il le dit.
      if (err instanceof AiError && typeof err.costUsd === "number") costUsd += err.costUsd;
      error = err;
      break;
    }
  }
  return { judgments, costUsd, calls, error };
}
