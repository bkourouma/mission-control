import { EXCERPT_MAX_CHARS } from "./types";

/** Entrée bornée avant tout traitement (le texte d'un modèle peut être énorme). */
const MAX_INPUT_CHARS = 50_000;

/** Retire les caractères de contrôle (sauf saut de ligne) et les caractères invisibles de direction/largeur nulle ; la tabulation devient un espace. */
function stripControl(s: string): string {
  let out = "";
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    if (c === 9) out += " ";
    else if (c === 10) out += ch;
    else if (c < 32 || (c >= 0x7f && c <= 0x9f) || (c >= 0x200b && c <= 0x200f) || c === 0x2028 || c === 0x2029) continue;
    else if ((c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069) || c === 0xfeff) continue;
    else out += ch;
  }
  return out;
}

/**
 * Extrait en TEXTE BRUT d'une réponse de modèle (donnée non fiable) : balises HTML et caractères de contrôle retirés,
 * espaces compactés, un seul saut de ligne entre paragraphes, coupe sur une limite de mot avec « … ».
 * Aucune entité n'est décodée : « &lt;script&gt; » reste du texte inerte.
 * Ne renvoie jamais plus de `max` caractères.
 */
export function makeExcerpt(text: string, max: number = EXCERPT_MAX_CHARS): string {
  if (typeof text !== "string" || !text || max <= 0) return "";
  let s = text.slice(0, MAX_INPUT_CHARS);
  s = s
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<\/?[a-zA-Z!][^>]*>/g, " ");
  s = s.replace(/\r\n?/g, "\n").replace(/\t/g, " ");
  s = stripControl(s);
  const lines = s
    .split("\n")
    .map((l) => l.replace(/ {2,}/g, " ").trim())
    .filter((l) => l.length > 0);
  const flat = lines.join("\n");
  if (flat.length <= max) return flat;
  if (max === 1) return "…";
  let cut = flat.slice(0, max - 1);
  const lastSpace = Math.max(cut.lastIndexOf(" "), cut.lastIndexOf("\n"));
  // On recule sur une limite de mot, sauf si cela viderait presque tout l'extrait.
  if (lastSpace > (max - 1) / 2) cut = cut.slice(0, lastSpace);
  cut = cut.replace(/[\s,;:.\-–—]+$/u, "");
  return `${cut}…`;
}
