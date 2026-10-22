/**
 * Format des plages de surlignage pour l'éditeur TipTap (ProseMirror).
 *
 * Les notes décrivent chaque phrase par une `HighlightRange` (voir model.ts) :
 *   - `blockIndex` : numéro du bloc de texte (« textblock ») qui contient la phrase, dans l'ordre du document ;
 *   - `from` / `to` : positions de la phrase DANS le texte de ce bloc (`from` inclus, `to` exclu, unités UTF-16) ;
 *   - `start` / `end` : positions dans le texte brut du document (`ScoringDetails.text`, les blocs joints par « \n ») ;
 *   - `topicId` : sujet du brief couvert par la phrase, null si aucun.
 *
 * Correspondance avec ProseMirror. Le n-ième bloc des notes est le n-ième nœud `textblock` (paragraphe, titre,
 * bloc de code, ou texte directement porté par un élément de liste ou de citation) rencontré par `doc.descendants`.
 * Chaque caractère du texte d'un bloc occupe exactement UNE position de l'éditeur : un saut de ligne forcé (<br>)
 * est le caractère « \n », une image en ligne est le caractère U+FFFC. Si `pos` est la position (renvoyée par
 * `doc.descendants`) du début du nœud bloc, le caractère d'indice k du bloc se trouve à `pos + 1 + k`.
 *
 * Usage côté écran :
 *
 *   const positions: number[] = [];
 *   editor.state.doc.descendants((node, pos) => {
 *     if (node.isTextblock) positions.push(pos);
 *   });
 *   const ranges = toEditorRanges(details.highlights, positions);
 *   // ranges[i] = { from, to, topicId } : positions ProseMirror prêtes pour Decoration.inline(from, to, { class })
 *
 * Précautions : les plages ne sont valables que pour le HTML analysé ; si le document a changé depuis, il faut
 * refaire l'analyse (ou ignorer le résultat). `toEditorRanges` ignore sans lever d'erreur les plages dont le
 * bloc n'existe plus (positions plus courtes que les blocs analysés) et renvoie les autres.
 *
 * Fonctions pures, sans dépendance serveur.
 */
import type { HighlightRange } from "./model";

/** Plage exploitable telle quelle par `Decoration.inline` ou `editor.commands.setTextSelection`. */
export interface EditorRange {
  /** Position ProseMirror de début (incluse). */
  from: number;
  /** Position ProseMirror de fin (exclue). */
  to: number;
  topicId: string | null;
}

/**
 * Convertit les plages des notes en positions ProseMirror.
 * @param textblockPositions position (`pos` de `doc.descendants`) de chaque nœud `textblock`, dans l'ordre du document.
 */
export function toEditorRanges(ranges: readonly HighlightRange[], textblockPositions: readonly number[]): EditorRange[] {
  const result: EditorRange[] = [];
  for (const range of ranges) {
    const blockPos = textblockPositions[range.blockIndex];
    if (blockPos === undefined || range.to <= range.from) continue;
    result.push({ from: blockPos + 1 + range.from, to: blockPos + 1 + range.to, topicId: range.topicId });
  }
  return result;
}

/** Plage qui contient une position du texte brut du document (début inclus, fin exclue), ou null. Recherche dichotomique. */
export function findRangeAt(ranges: readonly HighlightRange[], offset: number): HighlightRange | null {
  let low = 0;
  let high = ranges.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const range = ranges[mid];
    if (offset < range.start) high = mid - 1;
    else if (offset >= range.end) low = mid + 1;
    else return range;
  }
  return null;
}

/** Plages d'un seul sujet (bascule « afficher ce sujet »). `null` : les phrases sans sujet. */
export function rangesOfTopic(ranges: readonly HighlightRange[], topicId: string | null): HighlightRange[] {
  return ranges.filter((range) => range.topicId === topicId);
}

/**
 * Indice de couleur d'un sujet (0 à `palette - 1`), stable tant que l'ordre des sujets du brief ne change pas :
 * l'écran en tire une classe CSS (`topic-0` … `topic-N`). Sujet inconnu : -1.
 */
export function topicColorIndex(topicIds: readonly string[], topicId: string | null, palette = 8): number {
  if (topicId === null || palette < 1) return -1;
  const index = topicIds.indexOf(topicId);
  return index < 0 ? -1 : index % palette;
}
