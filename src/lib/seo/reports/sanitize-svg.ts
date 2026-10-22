/**
 * Nettoyage d'un logo SVG avant enregistrement : liste blanche stricte de balises et d'attributs, rien d'actif
 * (ni script, ni style, ni image, ni lien, ni animation), aucune référence externe.
 *
 * Principe : un prétraitement retire d'abord ce qui ne doit jamais survivre (DOCTYPE et entités, commentaires,
 * instructions de traitement, CDATA, éléments dangereux et leur contenu), puis `sanitize-html` en mode XML
 * (casse conservée) applique la liste blanche ; chaque attribut est filtré à la main (valeur comprise).
 * Le résultat porte `xmlns` sur sa racine, indispensable pour s'afficher dans une balise <img>.
 */
import sanitizeHtml from "sanitize-html";

const ALLOWED_TAGS = [
  "svg", "g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon", "defs", "linearGradient", "radialGradient",
  "stop", "clipPath", "mask", "title", "desc", "text", "tspan", "symbol", "use",
] as const;

/** Balise en minuscules vers sa forme canonique (le HTML mélange parfois les casses : `<LINEARGRADIENT>` reste reconnu). */
const CANONICAL_TAG = new Map<string, string>(ALLOWED_TAGS.map((t) => [t.toLowerCase(), t]));

/** Balises sans contenu, écrites auto-fermantes. */
const SELF_CLOSING = ["path", "circle", "ellipse", "rect", "line", "polyline", "polygon", "stop", "use"];

/** Balises qui dessinent : un SVG sans aucune d'elles est inutilisable. */
const DRAWING_TAGS = ["path", "circle", "ellipse", "rect", "line", "polyline", "polygon", "text", "use"];

const ALLOWED_ATTRS = [
  "id", "class", "viewBox", "width", "height", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "fx", "fy", "d", "points",
  "fill", "fill-opacity", "fill-rule", "clip-rule", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-miterlimit",
  "stroke-dasharray", "stroke-dashoffset", "stroke-opacity", "opacity", "transform", "offset", "stop-color", "stop-opacity",
  "gradientUnits", "gradientTransform", "spreadMethod", "clip-path", "mask", "clipPathUnits", "maskUnits", "maskContentUnits",
  "preserveAspectRatio", "font-size", "font-family", "font-weight", "font-style", "text-anchor", "dx", "dy", "textLength",
];
const ATTR_BY_LOWER = new Map<string, string>(ALLOWED_ATTRS.map((a) => [a.toLowerCase(), a]));

/** Éléments retirés AVEC leur contenu. */
const DANGEROUS_ELEMENTS =
  "script|style|foreignobject|image|a|animate\\w*|set|iframe|object|embed|audio|video|canvas|switch|handler|listener|feimage|filter|pattern|marker|cursor|view|metadata|font|font-face|glyph|html|body|link|meta|base";

const ID_REF = /^#[A-Za-z_][\w.:-]*$/;
const URL_REF = /^url\(\s*#[A-Za-z_][\w.:-]*\s*\)$/;

/** Vrai si la valeur d'attribut est sans danger. */
function safeValue(name: string, value: string): boolean {
  if (value.length > 4000) return false;
  // Espaces et caractères de contrôle retirés avant la recherche de schémas camouflés (« java\tscript: »).
  const squashed = value.replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, "").toLowerCase();
  if (/javascript:|vbscript:|data:|expression\(|@import|<|>/.test(squashed)) return false;
  if (/url\s*\(/i.test(value)) {
    // Toute occurrence de url( doit être une référence interne, éventuellement suivie d'un repli de couleur.
    const withoutFallback = value.trim().replace(/\s+(none|#[0-9a-fA-F]{3,8}|[a-zA-Z]+)$/, "");
    if (!URL_REF.test(withoutFallback)) return false;
    if (!["fill", "stroke", "clip-path", "mask"].includes(name)) return false;
  }
  return true;
}

function filterAttributes(tag: string, attribs: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [rawName, value] of Object.entries(attribs)) {
    const lower = rawName.toLowerCase();
    if (lower.startsWith("on")) continue;
    if (lower === "href" || lower === "xlink:href") {
      // Seul `use` peut référencer, et seulement un fragment interne (écrit `href`, sans espace de noms xlink).
      if (tag === "use" && ID_REF.test(value.trim())) out.href = value.trim();
      continue;
    }
    const name = ATTR_BY_LOWER.get(lower);
    if (!name) continue;
    if (!safeValue(name, value)) continue;
    out[name] = value;
  }
  return out;
}

/** Retire ce qui ne doit jamais survivre, avant l'analyse. */
function preclean(raw: string): string {
  let s = raw.replace(/^﻿/, "");
  s = s.replace(/<!--[\s\S]*?-->/g, "");
  s = s.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, "");
  s = s.replace(/<\?[\s\S]*?\?>/g, "");
  // DOCTYPE, avec son éventuel sous-ensemble interne (entités).
  s = s.replace(/<!DOCTYPE[^[>]*(\[[\s\S]*?\])?\s*>/gi, "");
  s = s.replace(/<!ENTITY[\s\S]*?>/gi, "");
  s = s.replace(/<!(?!--)[\s\S]*?>/g, "");
  // Éléments dangereux, contenu compris.
  const pair = new RegExp(`<(${DANGEROUS_ELEMENTS})\\b[^>]*?(?:/>|>[\\s\\S]*?</\\1\\s*>)`, "gi");
  let previous: string;
  do {
    previous = s;
    s = s.replace(pair, "");
  } while (s !== previous);
  // Balise dangereuse restée ouverte sans fermeture : on retire au moins la balise.
  s = s.replace(new RegExp(`</?(${DANGEROUS_ELEMENTS})\\b[^>]*>`, "gi"), "");
  return s;
}

/** Vrai si la racine est unique et fermée en dernier, sans second élément autour. */
function singleRoot(markup: string): boolean {
  let depth = 0;
  let closedRoot = false;
  for (const m of markup.matchAll(/<(\/?)([A-Za-z][\w:-]*)\b[^>]*?(\/?)>/g)) {
    if (closedRoot) return false;
    const closing = m[1] === "/";
    const selfClosing = m[3] === "/";
    if (closing) depth -= 1;
    else if (!selfClosing) depth += 1;
    if (depth < 0) return false;
    if (depth === 0 && (closing || selfClosing)) closedRoot = true;
  }
  return depth === 0 && closedRoot;
}

/** Renvoie un SVG sûr (avec `xmlns`), ou null s'il est inutilisable. */
export function sanitizeSvg(raw: string): string | null {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  const cleaned = preclean(raw);
  if (!/<svg[\s>/]/i.test(cleaned)) return null;

  const transformTags: Record<string, sanitizeHtml.Transformer> = {
    "*": (tagName, attribs) => {
      const canonical = CANONICAL_TAG.get(tagName.toLowerCase());
      if (!canonical) return { tagName, attribs: {} };
      return { tagName: canonical, attribs: filterAttributes(canonical, attribs) };
    },
  };

  const out = sanitizeHtml(cleaned, {
    allowedTags: [...ALLOWED_TAGS],
    allowedAttributes: false,
    allowVulnerableTags: false,
    disallowedTagsMode: "discard",
    selfClosing: SELF_CLOSING,
    transformTags,
    parser: { xmlMode: true, lowerCaseTags: false, lowerCaseAttributeNames: false, decodeEntities: true },
  }).trim();

  // On exige que la sortie soit exactement une racine <svg> : pas de texte ni d'élément autour.
  if (!out.startsWith("<svg")) return null;
  if (!singleRoot(out)) return null;
  if (!DRAWING_TAGS.some((t) => new RegExp(`<${t}[\\s/>]`).test(out))) return null;

  // Un `&` restant doit former une entité XML connue ; sinon le fichier ne serait pas du XML valide.
  if (/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(out)) return null;

  return out.replace(/^<svg\b/, '<svg xmlns="http://www.w3.org/2000/svg"');
}
