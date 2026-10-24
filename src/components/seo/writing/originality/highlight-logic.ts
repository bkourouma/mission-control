/**
 * Logique pure du surlignage des passages « repris » (onglet Originalité) : aucun accès à TipTap ni au navigateur.
 *
 * Les passages sont des décalages UTF-16 dans `htmlToText(html)` du texte analysé. Avant tout surlignage, on vérifie que
 * le texte actuel de l'éditeur est exactement celui qui a été analysé : sinon rien n'est surligné (jamais de décalage).
 */
import { buildPlainIndex, plainRangeToPositions, type PositionRange, type TextBlock } from "../editor-logic";

export interface OriginalityHighlightSource {
  passages: readonly { start: number; end: number }[];
  /** Reformulations probables, surlignées autrement que les passages repris (facultatif : absent = aucune). */
  paraphrases?: readonly { start: number; end: number }[];
  /** `htmlToText` du texte pour lequel le relevé a été calculé. */
  expectedText: string;
}

/** Plages ProseMirror des passages, triées, sans chevauchement (les plages qui se touchent ou se chevauchent sont fusionnées). */
export function originalityEditorRanges(source: OriginalityHighlightSource | null, blocks: readonly TextBlock[]): PositionRange[] {
  if (!source || source.passages.length === 0) return [];
  const index = buildPlainIndex(blocks);
  if (index.text !== source.expectedText) return [];
  const ranges: PositionRange[] = [];
  for (const passage of source.passages) {
    const range = plainRangeToPositions(index, passage.start, passage.end);
    if (range && range.to > range.from) ranges.push(range);
  }
  ranges.sort((a, b) => a.from - b.from || a.to - b.to);
  const merged: PositionRange[] = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range.from <= last.to) last.to = Math.max(last.to, range.to);
    else merged.push({ ...range });
  }
  return merged;
}

/**
 * Plages ProseMirror des reformulations probables : mêmes garde-fous que `originalityEditorRanges` (texte exactement celui
 * analysé), triées et fusionnées ; une plage qui recouvre un passage repris est retirée (le surlignage « repris » prime).
 */
export function originalityParaphraseRanges(source: OriginalityHighlightSource | null, blocks: readonly TextBlock[]): PositionRange[] {
  const paraphrases = source?.paraphrases ?? [];
  if (!source || paraphrases.length === 0) return [];
  const index = buildPlainIndex(blocks);
  if (index.text !== source.expectedText) return [];
  const copied = originalityEditorRanges(source, blocks);
  const ranges: PositionRange[] = [];
  for (const paraphrase of paraphrases) {
    const range = plainRangeToPositions(index, paraphrase.start, paraphrase.end);
    if (!range || range.to <= range.from) continue;
    if (copied.some((c) => range.from < c.to && range.to > c.from)) continue;
    ranges.push(range);
  }
  ranges.sort((a, b) => a.from - b.from || a.to - b.to);
  const merged: PositionRange[] = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range.from <= last.to) last.to = Math.max(last.to, range.to);
    else merged.push({ ...range });
  }
  return merged;
}

/** Plage ProseMirror d'un seul passage ; `null` si le texte a changé depuis le relevé ou si la plage est invalide. */
export function originalityRangeOf(
  source: { start: number; end: number; expectedText: string },
  blocks: readonly TextBlock[],
): PositionRange | null {
  const index = buildPlainIndex(blocks);
  if (index.text !== source.expectedText) return null;
  return plainRangeToPositions(index, source.start, source.end);
}
