/**
 * Nettoyage du HTML produit par le modèle avant de l'écrire dans un document : uniquement les balises que l'éditeur
 * (TipTap) sait afficher — h2, h3, p, ul, ol, li, strong, em, a. Tout le reste (scripts, styles, gestionnaires,
 * images, iframes, balises inconnues) disparaît ; le texte des balises retirées est conservé.
 */
import sanitizeHtml from "sanitize-html";

export const EDITOR_ALLOWED_TAGS = ["h2", "h3", "p", "ul", "ol", "li", "strong", "em", "a"] as const;

/** Retire les clôtures de code (```html … ```) que certains modèles ajoutent autour du HTML. */
export function stripCodeFences(text: string): string {
  const match = /^\s*```[a-zA-Z]*[ \t]*\r?\n([\s\S]*?)\r?\n?```\s*$/.exec(text);
  if (match) return match[1];
  // Clôture ouverte sans fermeture (flux interrompu).
  return text.replace(/^\s*```[a-zA-Z]*[ \t]*\r?\n/, "");
}

/** HTML de l'éditeur : balises autorisées seulement, liens http(s) et mailto seulement, paragraphes vides retirés. */
export function sanitizeEditorHtml(raw: string): string {
  const clean = sanitizeHtml(stripCodeFences(raw ?? ""), {
    allowedTags: [...EDITOR_ALLOWED_TAGS],
    allowedAttributes: { a: ["href"] },
    allowedSchemes: ["http", "https", "mailto"],
    allowedSchemesAppliedToAttributes: ["href"],
    allowProtocolRelative: false,
    disallowedTagsMode: "discard",
    transformTags: {
      h1: "h2",
      h4: "h3",
      h5: "h3",
      h6: "h3",
      b: "strong",
      i: "em",
      div: "p",
    },
  });
  return clean
    .replace(/<p>\s*<\/p>/g, "")
    .replace(/>\s*\n\s*</g, ">\n<")
    .trim();
}
