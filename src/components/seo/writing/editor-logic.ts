/**
 * Logique pure de l'éditeur d'article (aucun accès à TipTap ni au navigateur) :
 * - conversion de texte brut en HTML, validation des adresses de lien ;
 * - surlignage des sujets : mise en correspondance des blocs de texte de l'analyse des notes avec ceux du document
 *   ProseMirror, puis conversion des plages en positions de l'éditeur ;
 * - contexte autour de la sélection, compteurs.
 *
 * Les notes décrivent chaque phrase par un numéro de bloc et une position dans le bloc. Avant d'afficher un surlignage,
 * on vérifie que le bloc de l'éditeur contient exactement le texte analysé : en cas de doute, le bloc n'est pas surligné.
 */
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { toEditorRanges, topicColorIndex, type EditorRange } from "@/lib/seo/writing/scoring/editor-ranges";
import type { HighlightRange } from "@/lib/seo/writing/scoring/model";
import { countWordsInHtml, isHttpUrl, HTTP_URL_ERROR } from "@/lib/seo/writing/types";

/* -------------------------------------------------------------------------- */
/* Texte brut → HTML                                                           */
/* -------------------------------------------------------------------------- */

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/**
 * Convertit un texte brut en HTML sûr : caractères spéciaux échappés, paragraphes séparés par une ligne vide,
 * sauts de ligne simples remplacés par `<br>`. Un texte vide donne une chaîne vide.
 */
export function textToHtml(text: string): string {
  const normalized = text.replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n[ \t]+/g, "\n");
  return normalized
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

/**
 * Si le texte ne forme qu'un seul paragraphe, son contenu en HTML sans balise `<p>` (pour remplacer une partie de phrase
 * sans couper le paragraphe en trois) ; sinon `null`.
 */
export function textToInlineHtml(text: string): string | null {
  const html = textToHtml(text);
  if (!html || html.indexOf("<p>", 1) !== -1) return null;
  return html.slice(3, -4);
}

/**
 * HTML à insérer dans l'éditeur pour une proposition de l'IA. Si le serveur a fourni un HTML nettoyé, il est inséré tel quel
 * (TipTap le filtre ensuite avec son schéma) ; un HTML réduit à un seul paragraphe est inséré sans la balise `<p>` quand on
 * remplace une partie de phrase (`inline`). Sans HTML, le texte brut est échappé et mis en paragraphes.
 */
export function htmlForInsertion(text: string, html: string | undefined, inline: boolean): string {
  const source = html?.trim();
  if (source) {
    const single = /^<p>((?:(?!<\/?p[\s>]).)*)<\/p>$/is.exec(source);
    return inline && single ? single[1] : source;
  }
  return (inline ? textToInlineHtml(text) : null) ?? textToHtml(text);
}

/* -------------------------------------------------------------------------- */
/* Liens                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Adresse acceptée dans le document : http(s) complet, ou lien interne relatif (« /page », « #ancre »).
 * Les liens relatifs existent déjà dans des contenus générés ou importés : les refuser les supprimerait
 * silencieusement au chargement. Tout le reste (javascript:, data:, mailto:, ftp:…) est refusé.
 */
export function isAllowedLinkHref(href: string | null | undefined): boolean {
  if (!href) return false;
  const value = href.trim();
  if (/^\/(?!\/)/.test(value) || value.startsWith("#")) return !/\s/.test(value);
  return isHttpUrl(value);
}

export type LinkInputResult = { ok: true; url: string } | { ok: false; error: string };

/** Valide l'adresse saisie dans la barre d'outils : http(s) uniquement. */
export function parseLinkInput(input: string): LinkInputResult {
  const value = input.trim();
  if (!value) return { ok: false, error: "Saisissez l'adresse du lien." };
  if (!isHttpUrl(value)) return { ok: false, error: HTTP_URL_ERROR };
  return { ok: true, url: value };
}

/* -------------------------------------------------------------------------- */
/* Blocs de texte et positions                                                 */
/* -------------------------------------------------------------------------- */

/** Suite continue de texte dans le document : `pos` est la position ProseMirror de son premier caractère. */
export interface TextBlock {
  pos: number;
  text: string;
}

/**
 * Blocs de texte d'un document ProseMirror. Un bloc est une suite de noeuds de texte contigus d'un même paragraphe,
 * d'un titre ou d'un élément de liste (le gras ou le lien ne coupent pas le bloc ; un saut de ligne forcé, si).
 */
export function collectTextBlocks(doc: ProseMirrorNode): TextBlock[] {
  const blocks: TextBlock[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    let current: TextBlock | null = null;
    node.forEach((child, offset) => {
      if (child.isText) {
        if (!current) current = { pos: pos + 1 + offset, text: "" };
        current.text += child.text ?? "";
      } else if (current) {
        blocks.push(current);
        current = null;
      }
    });
    if (current) blocks.push(current);
    return false;
  });
  return blocks;
}

/** Texte brut des notes, avec la position ProseMirror de chaque caractère. */
export interface PlainIndex {
  /** Équivalent de `htmlToText(html)` du même document. */
  text: string;
  /** `positions[i]` : position ProseMirror du caractère `i` de `text` (pour un « \n », celle du caractère précédent). */
  positions: number[];
}

const COLLAPSIBLE = /[ \t\f\v\r\n ]/;

/**
 * Reconstitue le texte brut des notes à partir des blocs, avec les mêmes règles que `htmlToText` :
 * espaces consécutifs réduits à un seul, espaces de début et de fin de bloc retirés, blocs vides ignorés,
 * blocs séparés par « \n ».
 */
export function buildPlainIndex(blocks: readonly TextBlock[]): PlainIndex {
  const chars: string[] = [];
  const positions: number[] = [];
  for (const block of blocks) {
    const startLength = chars.length;
    let pendingSpace = -1;
    for (let i = 0; i < block.text.length; i += 1) {
      const ch = block.text[i];
      if (COLLAPSIBLE.test(ch)) {
        if (chars.length > startLength && pendingSpace < 0) pendingSpace = i;
        continue;
      }
      if (pendingSpace >= 0) {
        chars.push(" ");
        positions.push(block.pos + pendingSpace);
        pendingSpace = -1;
      }
      chars.push(ch);
      positions.push(block.pos + i);
    }
    if (chars.length > startLength) {
      // Séparateur ajouté devant le bloc suivant : on le place après avoir su qu'il y aura un bloc suivant.
      chars.push("\n");
      positions.push(positions[positions.length - 1]);
    }
  }
  if (chars[chars.length - 1] === "\n") {
    chars.pop();
    positions.pop();
  }
  return { text: chars.join(""), positions };
}

export interface PositionRange {
  from: number;
  to: number;
}

/** Plage `[start, end)` du texte brut → plage ProseMirror ; `null` si elle est vide, inversée ou hors du texte. */
export function plainRangeToPositions(index: PlainIndex, start: number, end: number): PositionRange | null {
  if (!Number.isInteger(start) || !Number.isInteger(end)) return null;
  let s = Math.max(0, start);
  let e = Math.min(index.text.length, end);
  while (s < e && index.text[s] === "\n") s += 1;
  while (e > s && index.text[e - 1] === "\n") e -= 1;
  if (s >= e) return null;
  return { from: index.positions[s], to: index.positions[e - 1] + 1 };
}

/** Réduit les espaces comme le fait `htmlToText`, pour comparer une phrase au texte brut. */
function normalizeNeedle(text: string): string {
  return text.replace(/[ \t\f\v\r ]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
}

/**
 * Cherche `text` dans le texte brut et renvoie la plage de l'occurrence la plus proche de `near` (décalage attendu).
 * `null` si le texte est vide ou absent.
 */
export function locateText(index: PlainIndex, text: string, near = 0): { start: number; end: number } | null {
  const needle = normalizeNeedle(text);
  if (!needle) return null;
  let best = -1;
  let bestDistance = Number.POSITIVE_INFINITY;
  let from = 0;
  for (;;) {
    const found = index.text.indexOf(needle, from);
    if (found < 0) break;
    const distance = Math.abs(found - near);
    if (distance < bestDistance) {
      best = found;
      bestDistance = distance;
    }
    from = found + 1;
  }
  return best < 0 ? null : { start: best, end: best + needle.length };
}

/* -------------------------------------------------------------------------- */
/* Surlignage des sujets                                                       */
/* -------------------------------------------------------------------------- */

/** Bloc de texte (« textblock ») du document, avec la position de son nœud et son texte tel que les notes le lisent. */
export interface PositionedTextblock {
  pos: number;
  /** Texte du bloc : un saut de ligne forcé vaut « \n », une image en ligne vaut U+FFFC (une position chacun). */
  text: string;
}

const OBJECT_REPLACEMENT = "￼";

function leafText(leaf: ProseMirrorNode): string {
  return leaf.type.name === "hardBreak" || leaf.type.name === "hard_break" ? "\n" : OBJECT_REPLACEMENT;
}

/** Tous les blocs de texte du document, y compris les blocs vides, dans l'ordre de `doc.descendants`. */
export function collectTextblocks(doc: ProseMirrorNode): PositionedTextblock[] {
  const blocks: PositionedTextblock[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    blocks.push({ pos, text: node.textBetween(0, node.content.size, "", leafText) });
    return false;
  });
  return blocks;
}

/** Ce que l'éditeur tire de l'analyse des notes pour surligner : plages, texte des blocs analysés, ordre des sujets. */
export interface HighlightSource {
  /** Une plage par phrase (`details.highlights`). */
  ranges: readonly HighlightRange[];
  /** Texte de chaque bloc analysé, par numéro de bloc (`details.blocks`). */
  blockTexts: readonly string[];
  /** Identifiants des sujets du brief, dans l'ordre (couleur stable par rang). */
  topicIds: readonly string[];
}

const TRAILING_SPACES = /^[ \t\f\v\r ]*$/;

/** Même bloc ? Les espaces de fin ne décalent aucune position : les notes les retirent, l'éditeur les garde. */
function sameBlockText(analysed: string, actual: string): boolean {
  if (analysed === actual) return true;
  return actual.length > analysed.length && actual.startsWith(analysed) && TRAILING_SPACES.test(actual.slice(analysed.length));
}

/**
 * Position ProseMirror de chaque bloc analysé, par numéro de bloc ; un bloc sans correspondance sûre n'a pas de position
 * (case vide) et ne sera donc pas surligné. Les deux listes sont parcourues ensemble :
 * - textes égaux : blocs associés ;
 * - bloc analysé réduit à une image que l'éditeur ne compte pas comme bloc de texte : passé ;
 * - textes différents (texte modifié depuis l'analyse, espaces multiples ou de début de bloc qui décalent les positions) :
 *   le bloc n'est pas associé, mais les deux listes avancent.
 */
export function alignBlocks(analysedTexts: readonly string[], textblocks: readonly PositionedTextblock[]): number[] {
  const positions: number[] = [];
  let j = 0;
  for (let i = 0; i < analysedTexts.length && j < textblocks.length; i += 1) {
    const analysed = analysedTexts[i];
    const actual = textblocks[j];
    if (sameBlockText(analysed, actual.text)) {
      positions[i] = actual.pos;
      j += 1;
    } else if (analysed === OBJECT_REPLACEMENT && actual.text !== OBJECT_REPLACEMENT) {
      continue;
    } else {
      j += 1;
    }
  }
  return positions;
}

/** Plage de surlignage d'un sujet, en positions ProseMirror. */
export interface TopicEditorRange extends EditorRange {
  /** Rang de la couleur du sujet (0 à 7). */
  colorIndex: number;
}

/**
 * Plages à surligner : les phrases rattachées à un sujet du brief, converties en positions du document. Les blocs dont le
 * texte ne correspond plus à l'analyse sont laissés de côté. Résultat trié par position, sans chevauchement.
 */
export function topicEditorRanges(source: HighlightSource, textblocks: readonly PositionedTextblock[]): TopicEditorRange[] {
  const withTopic = source.ranges.filter((range) => range.topicId !== null);
  if (withTopic.length === 0) return [];
  const positions = alignBlocks(source.blockTexts, textblocks);
  const result: TopicEditorRange[] = [];
  for (const range of toEditorRanges(withTopic, positions)) {
    const colorIndex = topicColorIndex(source.topicIds, range.topicId);
    if (colorIndex < 0) continue;
    result.push({ ...range, colorIndex });
  }
  result.sort((a, b) => a.from - b.from || a.to - b.to);
  const kept: TopicEditorRange[] = [];
  for (const range of result) {
    const last = kept[kept.length - 1];
    if (last && range.from < last.to) continue;
    kept.push(range);
  }
  return kept;
}


/* -------------------------------------------------------------------------- */
/* Sélection                                                                   */
/* -------------------------------------------------------------------------- */

/** Borne un texte à `max` caractères (coupe sans laisser une moitié de caractère composé). */
export function clampText(text: string, max: number): string {
  if (text.length <= max) return text;
  let end = max;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return text.slice(0, end);
}

/**
 * Texte des paragraphes qui entourent la sélection (ceux qu'elle touche, plus le précédent et le suivant), sans HTML.
 * Au-delà de `max` caractères, une fenêtre de `max` caractères centrée sur la sélection est retenue.
 */
export function contextAround(blocks: readonly TextBlock[], selection: PositionRange, max: number): string {
  if (max <= 0 || blocks.length === 0) return "";
  const touching: number[] = [];
  blocks.forEach((block, i) => {
    if (block.pos <= selection.to && block.pos + block.text.length >= selection.from) touching.push(i);
  });
  if (touching.length === 0) return "";
  const first = Math.max(0, touching[0] - 1);
  const last = Math.min(blocks.length - 1, touching[touching.length - 1] + 1);
  const parts: string[] = [];
  let selectionOffset = 0;
  let measured = false;
  let length = 0;
  for (let i = first; i <= last; i += 1) {
    const block = blocks[i];
    if (!measured && block.pos + block.text.length >= selection.from) {
      selectionOffset = length + Math.max(0, Math.min(block.text.length, selection.from - block.pos));
      measured = true;
    }
    parts.push(block.text);
    length += block.text.length + 1;
  }
  const joined = parts.join("\n");
  if (joined.length <= max) return joined;
  const selectionLength = Math.max(0, selection.to - selection.from);
  const start = Math.max(0, Math.min(joined.length - max, Math.round(selectionOffset + selectionLength / 2 - max / 2)));
  return joined.slice(start, start + max);
}

/* -------------------------------------------------------------------------- */
/* Compteurs                                                                   */
/* -------------------------------------------------------------------------- */

/** Nombre de mots du contenu HTML de l'éditeur. */
export function wordCount(html: string): number {
  return countWordsInHtml(html);
}
