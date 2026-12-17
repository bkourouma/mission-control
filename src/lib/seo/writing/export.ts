/**
 * Export d'un document de rédaction en Word (.docx) ou en HTML autonome.
 *
 * Module pur (sans base de données). Le HTML de l'éditeur n'est jamais repris tel quel : l'export HTML passe par une
 * liste blanche stricte, l'export Word ne lit que les balises connues. Aucune image ni ressource distante n'est chargée.
 */
import { AlignmentType, Document, ExternalHyperlink, HeadingLevel, LevelFormat, Packer, Paragraph, TextRun } from "docx";
import { DomUtils, parseDOM } from "htmlparser2";
import sanitizeHtml from "sanitize-html";
import { jsonLdScriptTag } from "@/lib/seo/wordpress/json-ld";
import { SLUG_PATTERN } from "./types";

type DomNode = ReturnType<typeof parseDOM>[number];
type DomElement = Extract<DomNode, { name: string; children: unknown }>;
type Heading = (typeof HeadingLevel)[keyof typeof HeadingLevel];

/* -------------------------------------------------------------------------- */
/* Informations de publication (facultatives)                                  */
/* -------------------------------------------------------------------------- */

/** Fiche de publication d'un document ; tout champ absent, nul ou vide est simplement ignoré (document antérieur compris). */
export interface PublicationExtras {
  seoTitle?: string | null;
  metaDescription?: string | null;
  slug?: string | null;
  authorName?: string | null;
  authorBio?: string | null;
  sources?: { titre?: string | null; url?: string | null }[] | null;
  /** Texte JSON-LD stocké ; ajouté à l'export HTML seulement s'il est un JSON valide. */
  structuredData?: string | null;
}

const clean = (value: string | null | undefined): string => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");
const cleanMultiline = (value: string | null | undefined): string =>
  typeof value === "string" ? value.replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").trim() : "";

/** Slug affiché : seulement s'il est valide. */
const exportSlug = (value: string | null | undefined): string => {
  const slug = clean(value);
  return SLUG_PATTERN.test(slug) ? slug : "";
};

/** Sources dont l'adresse est un lien http ou https lisible ; le titre retombe sur l'adresse s'il est vide. */
function usableSources(sources: PublicationExtras["sources"]): { titre: string; url: string }[] {
  const out: { titre: string; url: string }[] = [];
  for (const source of sources ?? []) {
    const url = clean(source?.url);
    if (!/^https?:\/\/\S+$/i.test(url)) continue;
    try {
      new URL(url);
    } catch {
      continue;
    }
    out.push({ titre: clean(source?.titre) || url, url });
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* Nom de fichier                                                              */
/* -------------------------------------------------------------------------- */

const FILE_NAME_MAX = 80;

/**
 * Nom de fichier d'un export : minuscules, caractères interdits retirés, espaces remplacés par des tirets,
 * 80 caractères au plus (extension non comprise). `ascii` n'a ni accent ni caractère hors ASCII (en-tête classique) ;
 * `utf8` garde les lettres accentuées (à encoder en pourcentage pour la forme `filename*` de l'en-tête).
 */
export function exportFileName(base: string, ext: "docx" | "html" | "md" | "pdf"): { ascii: string; utf8: string } {
  const utf8Base = base
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\p{Cc}\\/:*?"<>|]+/gu, " ")
    .replace(/[^\p{L}\p{N}\s._-]+/gu, " ")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-._]+/, "")
    .slice(0, FILE_NAME_MAX)
    .replace(/[-._]+$/, "");
  const asciiBase = utf8Base
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^a-z0-9._-]+/g, "")
    .replace(/-{2,}/g, "-")
    .replace(/^[-._]+|[-._]+$/g, "");
  return { ascii: `${asciiBase || "document"}.${ext}`, utf8: `${utf8Base || "document"}.${ext}` };
}

/* -------------------------------------------------------------------------- */
/* HTML                                                                        */
/* -------------------------------------------------------------------------- */

const ALLOWED_TAGS = ["h1", "h2", "h3", "h4", "p", "ul", "ol", "li", "strong", "em", "b", "i", "br", "blockquote", "a"];
const ALLOWED_SCHEMES = ["http", "https", "mailto"];

const escapeHtml = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** Contenu de l'éditeur réduit à la liste blanche : seuls les liens http, https et mailto survivent, avec `rel` sûr. */
function cleanHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: { a: ["href", "rel"] },
    allowedSchemes: ALLOWED_SCHEMES,
    allowedSchemesAppliedToAttributes: ["href"],
    allowProtocolRelative: false,
    transformTags: {
      a: (tagName, attribs) => ({
        tagName,
        attribs: (attribs.href ? { href: attribs.href, rel: "noopener noreferrer" } : {}) as Record<string, string>,
      }),
    },
  });
}

const STYLE = `body{font-family:Georgia,"Times New Roman",serif;line-height:1.6;max-width:46rem;margin:2rem auto;padding:0 1rem;color:#1f2933}
h1,h2,h3,h4{line-height:1.25}blockquote{margin:1rem 0;padding-left:1rem;border-left:3px solid #cbd2d9;color:#52606d}`;

const EXTRA_STYLE = `aside.auteur{margin:2rem 0;padding:1rem;border:1px solid #cbd2d9;border-radius:6px;background:#f5f7fa}
aside.auteur h2{margin-top:0;font-size:1.1rem}section.sources li{margin:.25rem 0}`;

/** Paragraphes d'un texte libre : ligne vide = nouveau paragraphe, retour à la ligne simple = <br>. Tout est échappé. */
const textParagraphs = (text: string | null | undefined): string =>
  cleanMultiline(text)
    .split(/\n{2,}/)
    .filter((p) => p.trim())
    .map((p) => `<p>${p.split("\n").map((line) => escapeHtml(line.trim())).join("<br>")}</p>`)
    .join("\n");

/**
 * Document HTML complet et autonome (aucune ressource externe), titre échappé. Le seul script possible est le bloc JSON-LD
 * (`type="application/ld+json"`, non exécutable), ajouté seulement si les informations de publication en fournissent un valide.
 * Avec `publication` : titre SEO dans `<title>`, méta-description, slug, JSON-LD, puis encadré auteur et sources après l'article.
 */
export function exportHtml(title: string, html: string, publication?: PublicationExtras): string {
  const body = cleanHtml(html ?? "");
  const hasH1 = /<h1[\s>]/i.test(body);
  const safeTitle = escapeHtml(title.trim());
  const heading = hasH1 || !safeTitle ? "" : `<h1>${safeTitle}</h1>\n`;
  const p = publication ?? {};
  const seoTitle = clean(p.seoTitle);
  const description = clean(p.metaDescription);
  const slug = exportSlug(p.slug);
  const jsonLd = jsonLdScriptTag(p.structuredData);
  const head = [
    description ? `<meta name="description" content="${escapeHtml(description)}">` : "",
    slug ? `<!-- Slug conseillé pour WordPress : ${slug} -->\n<meta name="slug" content="${escapeHtml(slug)}">` : "",
    jsonLd ?? "",
  ].filter(Boolean);
  const authorName = clean(p.authorName);
  const authorBio = textParagraphs(p.authorBio);
  const author = authorName
    ? `<aside class="auteur">\n<h2>À propos de l'auteur</h2>\n<p><strong>${escapeHtml(authorName)}</strong></p>\n${authorBio ? `${authorBio}\n` : ""}</aside>\n`
    : "";
  const sources = usableSources(p.sources);
  const sourcesBlock =
    sources.length > 0
      ? `<section class="sources">\n<h2>Sources</h2>\n<ul>\n${sources
          .map((s) => `<li><a href="${escapeHtml(s.url)}" rel="noopener noreferrer">${escapeHtml(s.titre)}</a></li>`)
          .join("\n")}\n</ul>\n</section>\n`
      : "";
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${seoTitle ? escapeHtml(seoTitle) : safeTitle}</title>
${head.length > 0 ? `${head.join("\n")}\n` : ""}<style>${STYLE}${author || sourcesBlock ? `\n${EXTRA_STYLE}` : ""}</style>
</head>
<body>
${heading}${body}
${author}${sourcesBlock}</body>
</html>
`;
}

/* -------------------------------------------------------------------------- */
/* Word                                                                        */
/* -------------------------------------------------------------------------- */

const BULLET_REF = "puces";
const NUMBER_REF = "numerotation";
const MAX_LIST_LEVEL = 5;
const INDENT_STEP = 720;

const SKIPPED_TAGS = new Set(["script", "style", "noscript", "template", "iframe", "object", "embed", "head", "title", "svg", "img"]);
const HEADINGS: Record<string, Heading> = {
  h1: HeadingLevel.HEADING_1,
  h2: HeadingLevel.HEADING_2,
  h3: HeadingLevel.HEADING_3,
  h4: HeadingLevel.HEADING_4,
  h5: HeadingLevel.HEADING_4,
  h6: HeadingLevel.HEADING_4,
};
/** Éléments qui contiennent d'autres blocs sans mise en forme propre. */
const CONTAINER_TAGS = new Set(["div", "section", "article", "header", "footer", "main", "body", "html", "nav", "aside", "figure", "figcaption", "table", "thead", "tbody", "tr", "td", "th", "pre"]);

const isBlockTag = (name: string): boolean => name in HEADINGS || name === "p" || name === "ul" || name === "ol" || name === "li" || name === "blockquote" || CONTAINER_TAGS.has(name);

/** Morceau de texte en ligne, avant conversion en objets Word. */
type Piece = { kind: "br" } | { kind: "text"; text: string; bold: boolean; italic: boolean; link: string | null };

interface Format {
  bold: boolean;
  italic: boolean;
  link: string | null;
}
interface ListContext {
  ordered: boolean;
  level: number;
  instance: number;
}
interface BuildState {
  nextOrderedInstance: number;
}

/** Seules les adresses http, https et mailto deviennent des liens cliquables. */
function safeLink(href: string | undefined): string | null {
  const value = (href ?? "").trim();
  return /^(https?:\/\/|mailto:)\S+$/i.test(value) ? value : null;
}

function collectPieces(nodes: DomNode[], fmt: Format, out: Piece[]): void {
  for (const node of nodes) {
    if (DomUtils.isText(node)) {
      const text = node.data.replace(/[\s ]+/g, " ");
      if (text) out.push({ kind: "text", text, bold: fmt.bold, italic: fmt.italic, link: fmt.link });
    } else if (DomUtils.isTag(node)) {
      const name = node.name.toLowerCase();
      if (SKIPPED_TAGS.has(name)) continue;
      if (name === "br") out.push({ kind: "br" });
      else if (name === "strong" || name === "b") collectPieces(node.children, { ...fmt, bold: true }, out);
      else if (name === "em" || name === "i") collectPieces(node.children, { ...fmt, italic: true }, out);
      else if (name === "a") collectPieces(node.children, { ...fmt, link: fmt.link ?? safeLink(node.attribs.href) }, out);
      else collectPieces(node.children, fmt, out);
    }
  }
}

/** Retire les blancs en tête et en queue de ligne et supprime les morceaux devenus vides. */
function trimPieces(pieces: Piece[]): Piece[] {
  const result: Piece[] = [];
  let atLineStart = true;
  for (const piece of pieces) {
    if (piece.kind === "br") {
      const last = result[result.length - 1];
      if (last?.kind === "text") last.text = last.text.replace(/ +$/, "");
      result.push(piece);
      atLineStart = true;
      continue;
    }
    const text = atLineStart ? piece.text.replace(/^ +/, "") : piece.text;
    if (!text) continue;
    result.push({ ...piece, text });
    atLineStart = false;
  }
  const last = result[result.length - 1];
  if (last?.kind === "text") last.text = last.text.replace(/ +$/, "");
  return result.filter((p) => p.kind === "br" || p.text !== "");
}

function toRuns(pieces: Piece[]): (TextRun | ExternalHyperlink)[] {
  const runs: (TextRun | ExternalHyperlink)[] = [];
  let i = 0;
  while (i < pieces.length) {
    const piece = pieces[i];
    if (piece.kind === "br") {
      runs.push(new TextRun({ break: 1 }));
      i++;
    } else if (piece.link) {
      const link = piece.link;
      const children: TextRun[] = [];
      while (i < pieces.length) {
        const p = pieces[i];
        if (p.kind !== "text" || p.link !== link) break;
        children.push(new TextRun({ text: p.text, bold: p.bold || undefined, italics: p.italic || undefined, style: "Hyperlink" }));
        i++;
      }
      runs.push(new ExternalHyperlink({ link, children }));
    } else {
      runs.push(new TextRun({ text: piece.text, bold: piece.bold || undefined, italics: piece.italic || undefined }));
      i++;
    }
  }
  return runs;
}

interface ParagraphOptions {
  heading?: Heading;
  list?: ListContext | null;
  indent: number;
}

/** Un paragraphe Word, ou rien quand le contenu est vide. */
function paragraphFrom(nodes: DomNode[], opts: ParagraphOptions): Paragraph | null {
  const pieces: Piece[] = [];
  collectPieces(nodes, { bold: false, italic: false, link: null }, pieces);
  const trimmed = trimPieces(pieces);
  if (!trimmed.some((p) => p.kind === "text")) return null;
  const list = opts.list;
  return new Paragraph({
    children: toRuns(trimmed),
    ...(opts.heading ? { heading: opts.heading } : {}),
    ...(list ? { numbering: { reference: list.ordered ? NUMBER_REF : BULLET_REF, level: Math.min(list.level, MAX_LIST_LEVEL), instance: list.instance } } : {}),
    ...(opts.indent > 0 && !list ? { indent: { left: opts.indent } } : {}),
  });
}

/** Parcourt des nœuds : le texte hors balise de bloc forme un paragraphe, chaque bloc est converti à part. */
function blocks(nodes: DomNode[], state: BuildState, list: ListContext | null, indent: number): Paragraph[] {
  const out: Paragraph[] = [];
  let pending: DomNode[] = [];
  const flush = () => {
    const p = paragraphFrom(pending, { list, indent });
    if (p) out.push(p);
    pending = [];
  };
  for (const node of nodes) {
    if (DomUtils.isTag(node)) {
      const name = node.name.toLowerCase();
      if (SKIPPED_TAGS.has(name)) continue;
      if (isBlockTag(name)) {
        flush();
        out.push(...blockElement(node, name, state, list, indent));
        continue;
      }
    }
    pending.push(node);
  }
  flush();
  return out;
}

function blockElement(node: DomElement, name: string, state: BuildState, list: ListContext | null, indent: number): Paragraph[] {
  if (name in HEADINGS) {
    const p = paragraphFrom(node.children, { heading: HEADINGS[name], indent });
    return p ? [p] : [];
  }
  if (name === "p" && !list) {
    const p = paragraphFrom(node.children, { indent });
    return p ? [p] : [];
  }
  if (name === "ul" || name === "ol") {
    const ordered = name === "ol";
    const level = list ? list.level + 1 : 0;
    const instance = ordered ? ++state.nextOrderedInstance : 1;
    return blocks(node.children, state, { ordered, level, instance }, indent);
  }
  if (name === "blockquote") return blocks(node.children, state, list, indent + INDENT_STEP);
  // li (même hors liste), p dans une puce, conteneurs : le texte reste au contexte courant.
  return blocks(node.children, state, name === "li" ? (list ?? { ordered: false, level: 0, instance: 1 }) : list, indent);
}

const listLevels = (ordered: boolean) =>
  Array.from({ length: MAX_LIST_LEVEL + 1 }, (_, level) => ({
    level,
    format: ordered ? (level % 2 === 0 ? LevelFormat.DECIMAL : LevelFormat.LOWER_LETTER) : LevelFormat.BULLET,
    text: ordered ? `%${level + 1}.` : level % 2 === 0 ? "•" : "◦",
    alignment: AlignmentType.LEFT,
    style: { paragraph: { indent: { left: INDENT_STEP * (level + 1), hanging: 360 } } },
  }));

/** « Fiche de publication » en tête du fichier Word : seuls les champs renseignés y figurent (rien du tout sinon). */
function publicationSheet(p: PublicationExtras): Paragraph[] {
  const rows: [string, string][] = [
    ["Titre SEO", clean(p.seoTitle)],
    ["Méta-description", clean(p.metaDescription)],
    ["Slug", exportSlug(p.slug)],
  ];
  const filled = rows.filter(([, value]) => value);
  if (filled.length === 0) return [];
  return [
    new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun({ text: "Fiche de publication" })] }),
    ...filled.map(([label, value]) => new Paragraph({ children: [new TextRun({ text: `${label} : `, bold: true }), new TextRun({ text: value })] })),
  ];
}

/** Encadré auteur puis section « Sources » (liens http et https seulement) après l'article. */
function publicationFooter(p: PublicationExtras): Paragraph[] {
  const out: Paragraph[] = [];
  const authorName = clean(p.authorName);
  if (authorName) {
    out.push(new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun({ text: "À propos de l'auteur" })] }));
    out.push(new Paragraph({ children: [new TextRun({ text: authorName, bold: true })] }));
    for (const part of cleanMultiline(p.authorBio).split(/\n{2,}/)) {
      if (!part.trim()) continue;
      const lines = part.split("\n").map((line) => line.trim());
      const runs: TextRun[] = [];
      lines.forEach((line, i) => runs.push(new TextRun({ text: line, ...(i > 0 ? { break: 1 } : {}) })));
      out.push(new Paragraph({ children: runs }));
    }
  }
  const sources = usableSources(p.sources);
  if (sources.length > 0) {
    out.push(new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun({ text: "Sources" })] }));
    for (const source of sources) {
      out.push(
        new Paragraph({
          numbering: { reference: BULLET_REF, level: 0, instance: 1 },
          children: [new ExternalHyperlink({ link: source.url, children: [new TextRun({ text: source.titre, style: "Hyperlink" })] })],
        }),
      );
    }
  }
  return out;
}

/**
 * Fichier Word : titre en style « Title », vrais styles de titres, listes, gras, italique et liens cliquables.
 * Avec `publication` : une courte « Fiche de publication » en tête, puis l'article, l'encadré auteur et les sources.
 */
export async function exportDocx(title: string, html: string, publication?: PublicationExtras): Promise<Buffer> {
  const state: BuildState = { nextOrderedInstance: 0 };
  const body = blocks(parseDOM(html ?? ""), state, null, 0);
  const heading = new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun({ text: title.trim() })] });
  const sheet = publication ? publicationSheet(publication) : [];
  const footer = publication ? publicationFooter(publication) : [];
  const doc = new Document({
    title: title.trim() || undefined,
    numbering: {
      config: [
        { reference: BULLET_REF, levels: listLevels(false) },
        { reference: NUMBER_REF, levels: listLevels(true) },
      ],
    },
    sections: [{ children: [...sheet, heading, ...body, ...footer] }],
  });
  return Packer.toBuffer(doc);
}
