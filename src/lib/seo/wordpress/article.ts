/**
 * Préparation de l'article envoyé à WordPress : titre, contenu nettoyé, extrait, catégories et étiquettes.
 * Fonctions pures, sans accès réseau.
 */
import { sanitizeEditorHtml } from "@/lib/seo/writing/editor-html";
import { WP_LIMITS, WordPressError, type WpPostPayload } from "./types";

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  laquo: "«",
  raquo: "»",
  hellip: "…",
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body[0] === "#") {
      const code = body[1].toLowerCase() === "x" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return " ";
      return String.fromCodePoint(code);
    }
    return ENTITIES[body.toLowerCase()] ?? whole;
  });
}

/** Texte brut d'un fragment HTML : balises retirées (scripts et styles avec leur contenu), entités décodées, espaces compactés. */
export function htmlToPlainText(html: string): string {
  const withoutBlocks = String(html ?? "")
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<(script|style)\b[\s\S]*$/gi, " ");
  const spaced = withoutBlocks.replace(/<\/?(p|h[1-6]|li|div|ul|ol|br|tr|td|th|blockquote)[^>]*>/gi, " ");
  // Les balises en ligne (strong, em, a…) disparaissent sans laisser d'espace.
  const noTags = spaced.replace(/<[^>]*>/g, "").replace(/<[^>]*$/g, "");
  return decodeEntities(noTags).replace(/\s+/g, " ").trim();
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, max).trim();
}

/**
 * Titre et extrait sont du TEXTE, mais WordPress les affiche sans échappement (`the_title`, `the_excerpt`) et ne les filtre pas
 * pour un compte qui a `unfiltered_html` (administrateur) : un « &lt;script&gt; » décodé deviendrait une vraie balise.
 * Les chevrons sont donc ré-encodés (WordPress les affiche tels quels) ; l'esperluette d'un texte ordinaire est laissée.
 */
function escapeAngleBrackets(text: string): string {
  return text.replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Garde-fou : retire toute balise dangereuse ou attribut d'événement qui aurait survécu au nettoyage. */
function stripDangerous(html: string): string {
  let out = html;
  for (let i = 0; i < 3; i++) {
    const before = out;
    out = out
      .replace(/<\s*(script|style|iframe)\b[\s\S]*?<\s*\/\s*\1\s*>/gi, "")
      .replace(/<\s*\/?\s*(script|style|iframe|object|embed)\b[^>]*>/gi, "")
      .replace(/(<[^>]*?)\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]*)/gi, "$1")
      .replace(/(<[^>]*?)\s+href\s*=\s*("\s*javascript:[^"]*"|'\s*javascript:[^']*')/gi, "$1");
    if (out === before) break;
  }
  return out;
}

/** Un texte trop long est refusé (jamais tronqué en silence : l'article envoyé serait incomplet). */
function capContent(html: string): string {
  if (html.length > WP_LIMITS.contentMaxChars) {
    throw new WordPressError(
      "INVALID_DATA",
      `Le texte est trop long pour être envoyé (plus de ${WP_LIMITS.contentMaxChars.toLocaleString("fr-FR")} caractères). Raccourcissez-le ou scindez-le en plusieurs articles.`,
    );
  }
  return html;
}

function cleanIds(values: unknown, max: number): number[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<number>();
  for (const v of values) {
    if (typeof v !== "number" || !Number.isSafeInteger(v) || v <= 0) continue;
    seen.add(v);
    if (seen.size >= max) break;
  }
  return [...seen];
}

export function buildPostPayload(input: {
  title: string;
  keyword: string;
  contentHtml: string;
  excerpt: string;
  categoryIds: number[];
  tagIds: number[];
}): WpPostPayload {
  const title = truncate(htmlToPlainText(input.title) || htmlToPlainText(input.keyword), WP_LIMITS.titleMax);
  if (!title) {
    throw new WordPressError("INVALID_DATA", "L'article n'a pas de titre : renseignez un titre ou un mot-clé avant l'envoi.");
  }
  const contentHtml = stripDangerous(capContent(stripDangerous(sanitizeEditorHtml(input.contentHtml ?? "")))).trim();
  if (!contentHtml || !htmlToPlainText(contentHtml)) {
    throw new WordPressError("INVALID_DATA", "Le texte est vide après nettoyage : il n'y a rien à envoyer à WordPress.");
  }
  return {
    title: escapeAngleBrackets(title),
    contentHtml,
    excerpt: escapeAngleBrackets(truncate(htmlToPlainText(input.excerpt ?? ""), WP_LIMITS.excerptMax)),
    categoryIds: cleanIds(input.categoryIds, WP_LIMITS.categoriesMax),
    tagIds: cleanIds(input.tagIds, WP_LIMITS.tagsMax),
  };
}

/** Extrait proposé : premier paragraphe en texte brut, coupé au dernier mot entier (« … » si coupé). */
export function suggestExcerpt(contentHtml: string, max = 155): string {
  const html = String(contentHtml ?? "");
  const para = /<p\b[^>]*>([\s\S]*?)<\/p\s*>/i.exec(html);
  let text = para ? htmlToPlainText(para[1]) : "";
  if (!text) text = htmlToPlainText(html);
  if (!text || max <= 0) return "";
  if (text.length <= max) return text;
  const room = Math.max(1, max - 1);
  const slice = text.slice(0, room + 1);
  const lastSpace = slice.lastIndexOf(" ");
  let cut = lastSpace > 0 ? slice.slice(0, lastSpace) : text.slice(0, room);
  cut = cut.replace(/[\s,;:.\-–—]+$/, "");
  return `${cut}…`;
}
