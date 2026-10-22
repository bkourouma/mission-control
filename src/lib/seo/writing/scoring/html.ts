/**
 * Analyse du contenu d'un éditeur TipTap (HTML) ou d'un texte brut en blocs de texte numérotés.
 *
 * Règles :
 * - Un « bloc » est un textblock ProseMirror : `<p>`, `<h1>`…`<h6>`, `<pre>` (toujours, même vides), et `<li>`,
 *   `<blockquote>`, `<td>`, `<th>`, `<div>`, `<dd>`, `<dt>`, `<figcaption>`, `<caption>` seulement s'ils portent
 *   directement du contenu en ligne (texte non blanc, `<br>`, `<img>`). Du texte nu hors de tout bloc forme un bloc « p ».
 * - Dans un bloc : `<br>` vaut un « \n », une `<img>` en ligne vaut U+FFFC (une position chacun, comme ProseMirror).
 *   Hors `<pre>`, les espaces, tabulations et fins de ligne du source (sauf U+00A0) se réduisent à une espace ; une
 *   espace en début de bloc, après un « \n » ou après une autre espace disparaît, ainsi que l'espace finale.
 * - `ParsedDocument.text` = textes des blocs joints par « \n » ; `start`/`end` s'y rapportent.
 * - Texte brut : chaque ligne devient un bloc « p » tel quel, sans décodage d'entités.
 *
 * Un seul balayage linéaire, sans DOM ni bibliothèque, tolérant au HTML mal formé.
 */
import type {
  BlockKind,
  ContentFormat,
  ParsedBlock,
  ParsedDocument,
  ParsedImage,
  ParsedLink,
} from "./model";

/* -------------------------------------------------------------------------- */
/* Constantes                                                                  */
/* -------------------------------------------------------------------------- */

const HTML_TAG_DETECTION = /<\/?[a-zA-Z!]/;
const OBJECT_REPLACEMENT = "￼";
const OBJECT_REPLACEMENT_CODE = 0xfffc;
const CODE_SPACE = 32;
const CODE_NEWLINE = 10;

/** Éléments dont le contenu est ignoré. */
const SKIPPED_TAGS = new Set(["script", "style", "noscript", "template", "svg", "head"]);

/** Éléments sans contenu ni balise fermante. */
const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

/** Éléments qui deviennent un bloc même vides. */
const TEXTBLOCK_TAGS = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "pre"]);

/** Éléments qui deviennent un bloc s'ils portent directement du contenu en ligne. */
const CONTAINER_KINDS: Record<string, BlockKind> = {
  li: "li",
  blockquote: "blockquote",
  td: "other",
  th: "other",
  div: "other",
  dd: "other",
  dt: "other",
  figcaption: "other",
  caption: "other",
};

/** Éléments structurels sans bloc propre : ils ferment seulement le bloc courant. */
const BOUNDARY_TAGS = new Set([
  "ul",
  "ol",
  "dl",
  "menu",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "colgroup",
  "section",
  "article",
  "aside",
  "header",
  "footer",
  "nav",
  "main",
  "figure",
  "address",
  "details",
  "summary",
  "fieldset",
  "form",
  "hr",
  "html",
  "body",
]);

/** Entités nommées reconnues (sensibles à la casse). */
const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ensp: " ",
  emsp: " ",
  thinsp: " ",
  shy: "­",
  hellip: "…",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  sbquo: "‚",
  bdquo: "„",
  laquo: "«",
  raquo: "»",
  ndash: "–",
  mdash: "—",
  euro: "€",
  pound: "£",
  yen: "¥",
  cent: "¢",
  copy: "©",
  reg: "®",
  trade: "™",
  deg: "°",
  middot: "·",
  bull: "•",
  sect: "§",
  para: "¶",
  times: "×",
  divide: "÷",
  plusmn: "±",
  frac12: "½",
  frac14: "¼",
  frac34: "¾",
  larr: "←",
  rarr: "→",
  oelig: "œ",
  OElig: "Œ",
  aelig: "æ",
  AElig: "Æ",
  szlig: "ß",
  agrave: "à",
  aacute: "á",
  acirc: "â",
  atilde: "ã",
  auml: "ä",
  aring: "å",
  ccedil: "ç",
  egrave: "è",
  eacute: "é",
  ecirc: "ê",
  euml: "ë",
  igrave: "ì",
  iacute: "í",
  icirc: "î",
  iuml: "ï",
  ntilde: "ñ",
  ograve: "ò",
  oacute: "ó",
  ocirc: "ô",
  otilde: "õ",
  ouml: "ö",
  ugrave: "ù",
  uacute: "ú",
  ucirc: "û",
  uuml: "ü",
  yacute: "ý",
  yuml: "ÿ",
  Agrave: "À",
  Aacute: "Á",
  Acirc: "Â",
  Atilde: "Ã",
  Auml: "Ä",
  Aring: "Å",
  Ccedil: "Ç",
  Egrave: "È",
  Eacute: "É",
  Ecirc: "Ê",
  Euml: "Ë",
  Igrave: "Ì",
  Iacute: "Í",
  Icirc: "Î",
  Iuml: "Ï",
  Ntilde: "Ñ",
  Ograve: "Ò",
  Oacute: "Ó",
  Ocirc: "Ô",
  Otilde: "Õ",
  Ouml: "Ö",
  Ugrave: "Ù",
  Uacute: "Ú",
  Ucirc: "Û",
  Uuml: "Ü",
  Yacute: "Ý",
};

const ENTITY_PATTERN = /&(#[xX][0-9a-fA-F]{1,8}|#[0-9]{1,8}|[A-Za-z][A-Za-z0-9]{1,10});/g;
const ASCII_BLANKS = /[ \t\r\n\f]+/g;
const NON_BLANK = /[^ \t\r\n\f]/;

/* -------------------------------------------------------------------------- */
/* Utilitaires                                                                 */
/* -------------------------------------------------------------------------- */

/** Décode les entités ; une entité inconnue ou invalide reste telle quelle. */
function decodeEntities(text: string): string {
  if (text.indexOf("&") === -1) return text;
  return text.replace(ENTITY_PATTERN, (match, body: string) => {
    if (body.charCodeAt(0) !== 35) return NAMED_ENTITIES[body] ?? match;
    const hex = body.charCodeAt(1) === 120 || body.charCodeAt(1) === 88;
    const code = hex ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
    if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return match;
    return String.fromCodePoint(code);
  });
}

function collapseBlanks(text: string): string {
  return text.replace(ASCII_BLANKS, " ");
}

function isBlankCode(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 12;
}

function isAsciiLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

/** Pose les positions des blocs et le texte global à partir des textes des blocs. */
function assemble(
  format: "html" | "text",
  raw: Array<Omit<ParsedBlock, "start" | "end">>,
  images: ParsedImage[],
  links: ParsedLink[],
): ParsedDocument {
  const blocks: ParsedBlock[] = [];
  let position = 0;
  for (const block of raw) {
    const start = position;
    const end = start + block.text.length;
    blocks.push({ ...block, start, end });
    position = end + 1;
  }
  return { format, blocks, text: raw.map((b) => b.text).join("\n"), images, links };
}

/* -------------------------------------------------------------------------- */
/* Texte brut                                                                  */
/* -------------------------------------------------------------------------- */

function parsePlainText(content: string): ParsedDocument {
  if (content === "") return assemble("text", [], [], []);
  const lines = content.replace(/\r\n?/g, "\n").split("\n");
  const raw = lines.map((text, index) => ({ index, kind: "p" as BlockKind, level: null, text }));
  return assemble("text", raw, [], []);
}

/* -------------------------------------------------------------------------- */
/* HTML                                                                        */
/* -------------------------------------------------------------------------- */

interface OpenTag {
  name: string;
  attrs: Map<string, string>;
  selfClosing: boolean;
  /** Position juste après le « > ». */
  end: number;
}

const rawCloseCache = new Map<string, RegExp>();

/** Expression qui retrouve la fin d'un élément ignoré (`</script>`, ou `</head>`/`<body>` pour l'en-tête). */
function closingPattern(name: string): RegExp {
  let pattern = rawCloseCache.get(name);
  if (!pattern) {
    pattern = new RegExp(name === "head" ? "</head[\\s/>]|<body[\\s/>]" : `</${name}[\\s/>]`, "gi");
    rawCloseCache.set(name, pattern);
  }
  return pattern;
}

function parseHtml(html: string): ParsedDocument {
  const n = html.length;
  const raw: Array<Omit<ParsedBlock, "start" | "end">> = [];
  const images: ParsedImage[] = [];
  const links: ParsedLink[] = [];

  /* Pile des éléments conteneurs ouverts (li, div…). */
  const containerTags: string[] = [];
  const containerKinds: BlockKind[] = [];

  /* Bloc courant. */
  let open = false;
  let kind: BlockKind = "p";
  let level: number | null = null;
  let inPre = false;
  let parts: string[] = [];
  let lastCode = 0;

  /* Lien courant. */
  let link: { href: string; parts: string[] } | null = null;

  /* Drapeaux de tolérance (évitent tout balayage répété). */
  let noMoreTags = false;
  let noDoubleQuote = false;
  let noSingleQuote = false;
  let quoteAware = true;

  function closeBlock(): void {
    if (link) link.parts.push(" ");
    if (!open) return;
    let text = parts.join("");
    if (!inPre && lastCode === CODE_SPACE) text = text.slice(0, -1);
    raw.push({ index: raw.length, kind, level, text });
    open = false;
    inPre = false;
    parts = [];
    lastCode = 0;
  }

  function openBlock(newKind: BlockKind, newLevel: number | null): void {
    closeBlock();
    open = true;
    kind = newKind;
    level = newLevel;
    inPre = newKind === "pre";
    parts = [];
    lastCode = 0;
  }

  function openImplicit(): void {
    openBlock(containerKinds.length > 0 ? containerKinds[containerKinds.length - 1] : "p", null);
  }

  function pushRaw(text: string): void {
    parts.push(text);
    lastCode = text.charCodeAt(text.length - 1);
  }

  /** Ajoute du texte (déjà décodé) au bloc ouvert, selon les règles d'espaces. */
  function appendText(decoded: string): void {
    if (inPre) {
      if (decoded) pushRaw(decoded);
      return;
    }
    let text = collapseBlanks(decoded);
    if (text.charCodeAt(0) === CODE_SPACE && (lastCode === 0 || lastCode === CODE_SPACE || lastCode === CODE_NEWLINE)) {
      text = text.slice(1);
    }
    if (text) pushRaw(text);
  }

  function handleText(segment: string): void {
    if (!segment) return;
    const decoded = decodeEntities(segment);
    if (link) link.parts.push(collapseBlanks(decoded));
    if (open) {
      appendText(decoded);
    } else if (NON_BLANK.test(decoded)) {
      openImplicit();
      appendText(decoded);
    }
  }

  function closeLink(): void {
    if (!link) return;
    let text = collapseBlanks(link.parts.join(""));
    if (text.startsWith(" ")) text = text.slice(1);
    if (text.endsWith(" ")) text = text.slice(0, -1);
    links.push({ href: link.href, text });
    link = null;
  }

  /** Lit une balise ouvrante à partir du nom (position `from`, juste après « < »). Null : balise jamais fermée. */
  function scanOpenTag(from: number, wantAttrs: boolean): OpenTag | null {
    let i = from;
    while (i < n) {
      const c = html.charCodeAt(i);
      if (isBlankCode(c) || c === 47 || c === 62) break;
      i++;
    }
    const name = html.slice(from, i).toLowerCase();
    const attrs = new Map<string, string>();

    if (!quoteAware) {
      const gt = html.indexOf(">", i);
      if (gt === -1) return null;
      if (wantAttrs) readSimpleAttrs(html.slice(i, gt), attrs);
      return { name, attrs, selfClosing: html.charCodeAt(gt - 1) === 47, end: gt + 1 };
    }

    let selfClosing = false;
    while (i < n) {
      const c = html.charCodeAt(i);
      if (c === 62) return { name, attrs, selfClosing, end: i + 1 };
      if (c === 47) {
        selfClosing = true;
        i++;
        continue;
      }
      if (isBlankCode(c)) {
        i++;
        continue;
      }
      selfClosing = false;
      const nameStart = i;
      i++; // au moins un caractère consommé (couvre un « = » parasite)
      while (i < n) {
        const d = html.charCodeAt(i);
        if (isBlankCode(d) || d === 61 || d === 62 || d === 47) break;
        i++;
      }
      const attrName = html.slice(nameStart, i).toLowerCase();
      let j = i;
      while (j < n && isBlankCode(html.charCodeAt(j))) j++;
      if (html.charCodeAt(j) !== 61) continue; // attribut sans valeur
      j++;
      while (j < n && isBlankCode(html.charCodeAt(j))) j++;
      const q = html.charCodeAt(j);
      let value: string;
      if (q === 34 || q === 39) {
        const closed = (q === 34 ? noDoubleQuote : noSingleQuote) ? -1 : html.indexOf(q === 34 ? '"' : "'", j + 1);
        if (closed === -1) {
          if (q === 34) noDoubleQuote = true;
          else noSingleQuote = true;
          // Guillemet jamais fermé : on le traite comme un caractère de valeur sans guillemet.
          let k = j;
          while (k < n && !isBlankCode(html.charCodeAt(k)) && html.charCodeAt(k) !== 62) k++;
          value = html.slice(j, k);
          i = k;
        } else {
          value = html.slice(j + 1, closed);
          i = closed + 1;
        }
      } else {
        let k = j;
        while (k < n && !isBlankCode(html.charCodeAt(k)) && html.charCodeAt(k) !== 62) k++;
        value = html.slice(j, k);
        i = k;
      }
      if (wantAttrs && !attrs.has(attrName)) attrs.set(attrName, value);
    }
    // Fin atteinte sans « > » : on se rabat sur le premier « > » sans tenir compte des guillemets.
    quoteAware = false;
    return scanOpenTag(from, wantAttrs);
  }

  function readSimpleAttrs(source: string, attrs: Map<string, string>): void {
    const pattern = /([^\s=/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+)))?/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(source)) !== null) {
      const key = match[1].toLowerCase();
      if (!attrs.has(key)) attrs.set(key, match[2] ?? match[3] ?? match[4] ?? "");
    }
  }

  function handleOpen(tag: OpenTag): void {
    const { name } = tag;
    if (TEXTBLOCK_TAGS.has(name)) {
      openBlock(name as BlockKind, name.length === 2 && name[0] === "h" ? Number(name[1]) : null);
      return;
    }
    const containerKind = CONTAINER_KINDS[name];
    if (containerKind) {
      closeBlock();
      const top = containerTags[containerTags.length - 1];
      const sibling =
        (name === "li" && top === "li") ||
        ((name === "td" || name === "th") && (top === "td" || top === "th")) ||
        ((name === "dd" || name === "dt") && (top === "dd" || top === "dt"));
      if (sibling) {
        containerTags.pop();
        containerKinds.pop();
      }
      containerTags.push(name);
      containerKinds.push(containerKind);
      return;
    }
    if (BOUNDARY_TAGS.has(name)) {
      closeBlock();
      return;
    }
    if (name === "br") {
      if (!open) openImplicit();
      pushRaw("\n");
      if (link) link.parts.push(" ");
      return;
    }
    if (name === "img") {
      const alt = tag.attrs.get("alt");
      images.push({ src: decodeEntities(tag.attrs.get("src") ?? ""), alt: alt === undefined ? null : decodeEntities(alt) });
      if (!open && containerKinds.length > 0) openImplicit();
      if (open) {
        parts.push(OBJECT_REPLACEMENT);
        lastCode = OBJECT_REPLACEMENT_CODE;
      }
      return;
    }
    if (name === "a") {
      closeLink();
      const href = tag.attrs.get("href");
      if (href !== undefined) link = { href: decodeEntities(href), parts: [] };
    }
  }

  function handleClose(name: string): void {
    if (TEXTBLOCK_TAGS.has(name) || BOUNDARY_TAGS.has(name)) {
      closeBlock();
    } else if (name in CONTAINER_KINDS) {
      closeBlock();
      const index = containerTags.lastIndexOf(name);
      if (index >= 0) {
        containerTags.length = index;
        containerKinds.length = index;
      }
    } else if (name === "a") {
      closeLink();
    }
  }

  let pos = 0;
  let textStart = 0;
  while (pos < n) {
    const lt = noMoreTags ? -1 : html.indexOf("<", pos);
    if (lt === -1) break;
    const next = html.charCodeAt(lt + 1);
    const isClose = next === 47;
    const nameCode = isClose ? html.charCodeAt(lt + 2) : next;

    if (next === 33 || next === 63) {
      // Commentaire, doctype ou instruction : ignorés.
      handleText(html.slice(textStart, lt));
      let end: number;
      if (html.startsWith("<!--", lt)) {
        const close = html.indexOf("-->", lt + 4);
        end = close === -1 ? n : close + 3;
      } else {
        const gt = html.indexOf(">", lt + 2);
        end = gt === -1 ? n : gt + 1;
      }
      pos = textStart = end;
      continue;
    }
    if (!isAsciiLetter(nameCode)) {
      pos = lt + 1; // « < » isolé : du texte
      continue;
    }

    if (isClose) {
      const gt = html.indexOf(">", lt + 2);
      if (gt === -1) {
        noMoreTags = true;
        break;
      }
      handleText(html.slice(textStart, lt));
      let nameEnd = lt + 2;
      while (nameEnd < gt && !isBlankCode(html.charCodeAt(nameEnd)) && html.charCodeAt(nameEnd) !== 47) nameEnd++;
      handleClose(html.slice(lt + 2, nameEnd).toLowerCase());
      pos = textStart = gt + 1;
      continue;
    }

    // Nom lu d'abord pour savoir si les attributs servent.
    let nameEnd = lt + 1;
    while (nameEnd < n && !isBlankCode(html.charCodeAt(nameEnd)) && html.charCodeAt(nameEnd) !== 47 && html.charCodeAt(nameEnd) !== 62) nameEnd++;
    const tagName = html.slice(lt + 1, nameEnd).toLowerCase();
    const tag = scanOpenTag(lt + 1, tagName === "a" || tagName === "img");
    if (!tag) {
      noMoreTags = true;
      break;
    }
    handleText(html.slice(textStart, lt));
    pos = textStart = tag.end;

    if (SKIPPED_TAGS.has(tag.name)) {
      if (!tag.selfClosing) {
        const pattern = closingPattern(tag.name);
        pattern.lastIndex = tag.end;
        const found = pattern.exec(html);
        if (!found) {
          pos = textStart = n;
        } else if (found[0].charCodeAt(1) !== 47) {
          pos = textStart = found.index; // `<body>` : l'en-tête s'arrête là
        } else {
          const gt = html.indexOf(">", found.index);
          pos = textStart = gt === -1 ? n : gt + 1;
        }
      }
      continue;
    }
    handleOpen(tag);
    if (VOID_TAGS.has(tag.name)) continue;
    if (tag.selfClosing) handleClose(tag.name);
  }

  handleText(html.slice(textStart));
  closeBlock();
  closeLink();
  return assemble("html", raw, images, links);
}

/* -------------------------------------------------------------------------- */
/* Point d'entrée                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Analyse un contenu. `auto` : HTML si une balise est détectée, texte brut sinon.
 * Contenu vide ou sans texte : aucun bloc et texte vide.
 */
export function parseContent(content: string, format: ContentFormat = "auto"): ParsedDocument {
  const resolved = format === "auto" ? (HTML_TAG_DETECTION.test(content) ? "html" : "text") : format;
  return resolved === "html" ? parseHtml(content) : parsePlainText(content);
}
