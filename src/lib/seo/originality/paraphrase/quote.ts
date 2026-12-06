/** Devis d'une analyse de reformulations : borne haute fixe (calculée avant la lecture des pages concurrentes). */
import { estimateMaxCostUsd } from "@/lib/seo/ai/pricing";
import { AI_COMPLETE_MAX_ATTEMPTS } from "@/lib/seo/ai/types";
import { PARAPHRASE_MAX_PAIRS } from "../types";
import { buildJudgeSystem, buildPairBlock, PARAPHRASE_JUDGE_MAX_OUTPUT_TOKENS } from "./judge";
import { MAX_SENTENCE_CHARS, PARAPHRASE_BATCH_SIZE } from "./types";

/** Nombre maximal d'appels IA d'une analyse. */
export const PARAPHRASE_JUDGE_MAX_CALLS = Math.ceil(PARAPHRASE_MAX_PAIRS / PARAPHRASE_BATCH_SIZE);

/** Pire cas d'une phrase après bornage et neutralisation des balises (`<donnees` -> `&lt;donnees`, +3 caractères pour 8) + marque de troncature. */
const WORST_SENTENCE_CHARS = Math.ceil((MAX_SENTENCE_CHARS * 11) / 8) + 20;

/**
 * Coût maximal (USD, 4 décimales par excès) d'une analyse de reformulations avec ce modèle :
 * coût d'un appel × nombre de lots × nombre maximal de tentatives du client IA (`AI_COMPLETE_MAX_ATTEMPTS`).
 */
export function estimateParaphraseMaxCostUsd(model: string): number {
  const systemChars = buildJudgeSystem().reduce((sum, block) => sum + block.text.length, 0);
  // Gabarit d'une paire (numéro à 2 chiffres au plus) sans les phrases, plus 2 phrases au pire cas, plus les séparateurs.
  const pairOverhead = buildPairBlock(99, "", "").length + 2;
  const userChars = "Jugez les paires suivantes.\n\n".length + PARAPHRASE_BATCH_SIZE * (pairOverhead + 2 * WORST_SENTENCE_CHARS);
  const perCall = estimateMaxCostUsd(model, {
    inputChars: systemChars + userChars,
    maxOutputTokens: PARAPHRASE_JUDGE_MAX_OUTPUT_TOKENS,
  });
  const total = perCall * PARAPHRASE_JUDGE_MAX_CALLS * AI_COMPLETE_MAX_ATTEMPTS;
  // Le bruit des flottants est écarté avant l'arrondi par excès.
  const cents = Math.ceil(Math.round(total * 1e8) / 1e4) / 1e4;
  return Math.max(0.0001, cents);
}
