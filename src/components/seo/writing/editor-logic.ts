/**
 * Logique pure de l'éditeur d'article (aucun accès à TipTap ni au navigateur) :
 * - conversion de texte brut en HTML, validation des adresses de lien ;
 * - correspondance entre les positions du « texte brut » des notes (`htmlToText`) et les positions du document ProseMirror ;
 * - contexte autour de la sélection, compteurs.
 *
 * Les notes calculent leurs surlignages sur `htmlToText(html)` : des décalages dans un texte où les blocs sont séparés
 * par « \n », où les espaces consécutifs sont réduits à un seul et où les blocs vides n'existent pas.
 * L'éditeur dessine ses décorations avec des positions ProseMirror : cette conversion se fait ici, à partir d'une
 * liste de blocs de texte lus dans le document (`collectTextBlocks`).
 */
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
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

/** Couleur CSS acceptée pour un surlignage (évite d'injecter autre chose qu'une couleur dans l'attribut `style`). */
export function isSafeCssColor(color: string): boolean {
  return /^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.]+%?(\s*,\s*[\d.]+%?){2,3}\s*\)|hsla?\(\s*[\d.]+(deg)?(\s*,\s*[\d.]+%?){2,3}\s*\))$/i.test(color.trim());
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

/** Phrase à surligner, positions dans le texte brut des notes. */
export interface HighlightInput {
  start: number;
  end: number;
  text: string;
  color: string;
}

export interface HighlightRange extends PositionRange {
  color: string;
}

/**
 * Convertit des surlignages exprimés en décalages du texte brut en plages ProseMirror.
 * - Plage vide, inversée ou non entière : ignorée.
 * - Le texte à `[start, end)` ne correspond plus à `text` (le texte a changé) : la phrase est cherchée par son texte,
 *   l'occurrence la plus proche de `start` est retenue ; absente, la phrase est ignorée.
 * - Les plages qui se chevauchent : la première (dans l'ordre du document) est conservée.
 * - Couleur inutilisable : phrase ignorée.
 * Le résultat est trié par position.
 */
export function highlightRanges(index: PlainIndex, highlights: readonly HighlightInput[]): HighlightRange[] {
  const found: HighlightRange[] = [];
  for (const h of highlights) {
    if (!Number.isInteger(h.start) || !Number.isInteger(h.end) || h.end <= h.start || h.start < 0) continue;
    if (!h.text.trim() || !isSafeCssColor(h.color)) continue;
    let start = h.start;
    let end = h.end;
    if (end > index.text.length || index.text.slice(start, end) !== h.text) {
      const located = locateText(index, h.text, h.start);
      if (!located) continue;
      start = located.start;
      end = located.end;
    }
    const range = plainRangeToPositions(index, start, end);
    if (range) found.push({ ...range, color: h.color });
  }
  found.sort((a, b) => a.from - b.from || a.to - b.to);
  const kept: HighlightRange[] = [];
  for (const range of found) {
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
