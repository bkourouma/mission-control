/** Petits utilitaires texte, purs (aucune dépendance) donc faciles à tester. */

export const MAX_BODY_CHARS = 20_000;

const ENTITIES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  hellip: "…",
  ndash: "–",
  mdash: "—",
  eacute: "é",
  egrave: "è",
  agrave: "à",
  ccedil: "ç",
};

export function decodeEntities(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, ent: string) => {
    if (ent[0] === "#") {
      const code = ent[1].toLowerCase() === "x" ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : match;
    }
    return ENTITIES[ent.toLowerCase()] ?? match;
  });
}

/** HTML → texte brut lisible (pas un vrai moteur de rendu : suffisant pour aperçu et analyse). */
export function htmlToText(html: string): string {
  const text = html
    .replace(/<head[\s\S]*?<\/head>/gi, " ")
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6]|table|blockquote)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, " ");
  return normalizeWhitespace(decodeEntities(text));
}

/** Uniformise les retours à la ligne et réduit les blancs sans casser les paragraphes. */
export function normalizeWhitespace(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[\t  ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Coupe proprement (à un espace) et ajoute « … » si le texte a été raccourci. */
export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  const slice = text.slice(0, max - 1);
  const lastSpace = slice.lastIndexOf(" ");
  return `${(lastSpace > max * 0.6 ? slice.slice(0, lastSpace) : slice).trimEnd()}…`;
}

function decodeBytes(bytes: Uint8Array, charset: string): string {
  try {
    return new TextDecoder(charset.toLowerCase()).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes); // charset inconnu : on tente l'UTF-8
  }
}

/** Décode les « encoded-words » RFC 2047 des en-têtes : `=?UTF-8?B?w4l0w6k=?=` → « Été ». */
export function decodeMimeWords(value: string): string {
  return value
    .replace(/(\?=)\s+(=\?)/g, "$1$2") // les espaces entre deux mots encodés adjacents sont ignorés
    .replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi, (_m, charset: string, enc: string, data: string) => {
      const bytes =
        enc.toLowerCase() === "b"
          ? Buffer.from(data, "base64")
          : Buffer.from(
              data
                .replace(/_/g, " ")
                .replace(/=([0-9a-f]{2})/gi, (_x, h: string) => String.fromCharCode(parseInt(h, 16))),
              "latin1",
            );
      return decodeBytes(bytes, charset.split("*")[0]);
    });
}

/** Décompose `Nom <adresse@domaine>` ou `adresse@domaine` (champ From / To d'un en-tête brut). */
export function parseAddress(raw: string | undefined): { name?: string; address: string } | null {
  if (!raw) return null;
  const decoded = decodeMimeWords(raw).trim();
  const angle = decoded.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>/);
  if (angle) return { name: angle[1].trim() || undefined, address: angle[2].trim().toLowerCase() };
  const bare = decoded.match(/[^\s<>,;]+@[^\s<>,;]+/);
  return bare ? { address: bare[0].toLowerCase() } : null;
}

/** Adresses d'un en-tête To/Cc (séparées par des virgules, sans casser `"Nom, Prénom" <a@b>`). */
export function parseAddressList(raw: string | undefined): string[] {
  if (!raw) return [];
  const out: string[] = [];
  for (const m of decodeMimeWords(raw).matchAll(/[^\s<>,;"]+@[^\s<>,;"]+/g)) out.push(m[0].toLowerCase());
  return out;
}

/** Retire les accents et met en minuscules : « Échéance » → « echeance ». Sert à la détection de mots-clés. */
export function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[’‘`]/g, "'")
    .toLowerCase();
}
