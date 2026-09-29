import sanitizeHtml from "sanitize-html";

/**
 * Nettoyage du HTML des emails AVANT stockage. Défense en profondeur : ce nettoyage ne suffit pas seul,
 * l'affichage se fait en plus dans une <iframe sandbox> sans scripts avec une politique CSP qui bloque
 * les images distantes tant que l'utilisateur ne les autorise pas (pixels espions).
 *
 * Retiré : scripts, styles <style>, formulaires, iframes, objets, <meta>/<link>/<base>, gestionnaires
 * d'événements (onclick…), protocoles dangereux (javascript:), CSS pouvant charger des ressources (url(), @import).
 */

export const MAX_HTML_INPUT = 500_000;
export const MAX_HTML_OUTPUT = 250_000;

const ALLOWED_TAGS = [
  "a", "abbr", "address", "article", "b", "blockquote", "br", "caption", "center", "cite", "code", "col", "colgroup",
  "dd", "del", "div", "dl", "dt", "em", "figcaption", "figure", "font", "footer", "h1", "h2", "h3", "h4", "h5", "h6",
  "header", "hr", "i", "img", "ins", "li", "mark", "ol", "p", "pre", "q", "s", "section", "small", "span", "strike",
  "strong", "sub", "sup", "table", "tbody", "td", "tfoot", "th", "thead", "time", "tr", "u", "ul",
];

const SAFE_VALUE = /^(?!.*(url\s*\(|expression|javascript:|@import|behavior|-moz-binding)).*$/i;
const STYLE_PROPS = [
  // `background` (raccourci) est indispensable : sans lui, un texte blanc prévu pour un bandeau coloré devient invisible.
  // Les images de fond (url(...)) sont de toute façon refusées par SAFE_VALUE.
  "color", "background", "background-color", "opacity", "float", "clear", "box-sizing", "font", "font-family", "font-size", "font-style", "font-weight", "line-height",
  "letter-spacing", "text-align", "text-decoration", "text-transform", "text-indent", "vertical-align", "white-space",
  "word-break", "overflow-wrap", "margin", "margin-top", "margin-right", "margin-bottom", "margin-left", "padding",
  "padding-top", "padding-right", "padding-bottom", "padding-left", "border", "border-top", "border-right",
  "border-bottom", "border-left", "border-color", "border-style", "border-width", "border-collapse", "border-spacing",
  "border-radius", "width", "min-width", "max-width", "height", "min-height", "max-height", "display", "list-style-type",
  "table-layout",
];

const config: sanitizeHtml.IOptions = {
  allowedTags: ALLOWED_TAGS,
  allowedAttributes: {
    "*": ["style", "align", "valign", "width", "height", "bgcolor", "border", "cellpadding", "cellspacing", "colspan", "rowspan", "dir", "lang", "title"],
    a: ["href", "name", "target", "rel", "title"],
    img: ["src", "alt", "width", "height", "title"],
    font: ["color", "face", "size"],
    col: ["span", "width"],
    colgroup: ["span", "width"],
  },
  allowedStyles: { "*": Object.fromEntries(STYLE_PROPS.map((p) => [p, [SAFE_VALUE]])) },
  allowedSchemes: ["http", "https", "mailto", "tel"],
  allowedSchemesByTag: { img: ["http", "https", "data"] },
  allowProtocolRelative: false,
  disallowedTagsMode: "discard",
  transformTags: {
    // Tous les liens s'ouvrent dans un nouvel onglet, sans transmettre l'origine.
    a: sanitizeHtml.simpleTransform("a", { target: "_blank", rel: "noopener noreferrer nofollow" }),
  },
};

/** Renvoie le HTML nettoyé, ou null s'il n'y a rien d'affichable (vide, trop gros). */
export function sanitizeEmailHtml(html: string | false | undefined | null): string | null {
  if (!html) return null;
  const clean = sanitizeHtml(html.slice(0, MAX_HTML_INPUT), config).trim();
  if (!clean || clean.length > MAX_HTML_OUTPUT) return null;
  // Rien d'autre que des balises vides ⇒ inutile de le garder.
  if (!/[\p{L}\p{N}]/u.test(clean.replace(/<[^>]+>/g, "")) && !/<img\b/i.test(clean)) return null;
  return clean;
}
