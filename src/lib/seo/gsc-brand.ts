/**
 * Termes de marque (Search Console) : logique PURE, sans Prisma ni Node, importable par des composants client.
 * Un terme est enregistré en minuscules (accents conservés) ; la comparaison se fait sur une forme « pliée »
 * (sans accents, espaces, tirets, apostrophes, points ni traits bas) pour que « Immo-Topia » et « immotopia » concordent.
 */

export type BrandMode = "all" | "brand" | "nonbrand";

/** Paramètre d'URL du filtre : absent = tout ; « marque » ; « hors-marque ». */
export const BRAND_PARAM = "marque";

export interface BrandFilter {
  mode: BrandMode;
  /** Termes enregistrés (forme de stockage). */
  terms: readonly string[];
}

export interface BrandTermsDto {
  terms: string[];
  /** Vrai si `Site.brandTerms` n'est pas null (un enregistrement a eu lieu). */
  saved: boolean;
  suggested: string[];
}

export const BRAND_TERMS_MAX = 20;
export const BRAND_TERM_MIN_CHARS = 3;
export const BRAND_TERM_MAX_CHARS = 60;

export function parseBrandMode(raw: string | string[] | null | undefined): BrandMode {
  const v = Array.isArray(raw) ? raw[0] : raw;
  if (v === "marque") return "brand";
  if (v === "hors-marque") return "nonbrand";
  return "all";
}

export function brandModeParam(mode: BrandMode): string | null {
  if (mode === "brand") return "marque";
  if (mode === "nonbrand") return "hors-marque";
  return null;
}

/** Copie des paramètres avec le filtre de marque posé (ou retiré pour « all »), les autres paramètres sont conservés. */
export function withBrandParam(base: URLSearchParams | string, mode: BrandMode): URLSearchParams {
  const params = new URLSearchParams(typeof base === "string" ? base : base.toString());
  const value = brandModeParam(mode);
  if (value === null) params.delete(BRAND_PARAM);
  else params.set(BRAND_PARAM, value);
  return params;
}

/**
 * DÉFINITION UNIQUE du pli de comparaison (utilisée par `foldBrandText` en JS ET par l'expression SQL de `gsc-brand-sql.ts`,
 * construite depuis ces mêmes tables : les deux côtés ne peuvent pas diverger) :
 * 1. les lettres ASCII majuscules passent en minuscules (le `lower()` de SQLite ne touche QUE l'ASCII) ; toute autre majuscule
 *    est dans la table ci-dessous (latin : Ā, Ø, É, Œ…) ou reste telle quelle (grec, cyrillique) ;
 * 2. chaque lettre latine accentuée de `BRAND_FOLD_MAP` (Latin-1 et Latin étendu A, minuscules et majuscules) devient son
 *    équivalent ASCII (œ → oe, æ → ae) ;
 * 3. les caractères de `BRAND_FOLD_STRIPPED` (espaces dont insécables, tirets, apostrophes, point, trait bas) et les marques
 *    combinantes U+0300 à U+036F (accents décomposés) sont supprimés ;
 * 4. tout le reste est conservé tel quel. Aucune normalisation Unicode (NFC / NFD) n'est faite, pour que JS et SQL restent identiques.
 */
const FOLD_GROUPS: ReadonlyArray<readonly [string, string]> = [
  ["a", "àáâãäåāăą"], ["c", "çćĉċč"], ["d", "ďđ"], ["e", "èéêëēĕėęě"], ["g", "ĝğġģ"], ["h", "ĥħ"], ["i", "ìíîïĩīĭįı"], ["j", "ĵ"],
  ["k", "ķ"], ["l", "ĺļľŀł"], ["n", "ñńņň"], ["o", "òóôõöøōŏő"], ["r", "ŕŗř"], ["s", "śŝşš"], ["t", "ţťŧ"], ["u", "ùúûüũūŭůűų"],
  ["w", "ŵ"], ["y", "ýÿŷ"], ["z", "źżž"],
];

function buildFoldMap(): ReadonlyArray<readonly [string, string]> {
  const out: Array<readonly [string, string]> = [];
  const add = (from: string, to: string) => {
    out.push([from, to]);
    const upper = from.toUpperCase();
    if (upper !== from && upper.length === 1 && upper.charCodeAt(0) > 127) out.push([upper, to]);
  };
  for (const [to, letters] of FOLD_GROUPS) for (const c of letters) add(c, to);
  add("œ", "oe");
  add("æ", "ae");
  return out;
}

/** Lettres non ASCII → remplacement ASCII (minuscules ET majuscules). Exportée : l'expression SQL est construite depuis elle. */
export const BRAND_FOLD_MAP: ReadonlyArray<readonly [string, string]> = buildFoldMap();

/** Caractères supprimés : espaces (dont U+00A0 et U+202F), tirets, apostrophes, accent grave, point, trait bas, marques combinantes. Constantes en dur. */
export const BRAND_FOLD_STRIPPED: readonly string[] = [
  " ", "\t", "\n", "\v", "\f", "\r", "\u00a0", "\u1680", "\u2000", "\u2001", "\u2002", "\u2003", "\u2004", "\u2005", "\u2006", "\u2007",
  "\u2008", "\u2009", "\u200a", "\u2028", "\u2029", "\u202f", "\u205f", "\u3000", "\ufeff",
  "-", "\u2010", "\u2011", "\u2013", "\u2014", "'", "\u2019", "`", ".", "_",
  ...Array.from({ length: 0x70 }, (_, i) => String.fromCharCode(0x300 + i)),
];

const FOLD_LOOKUP: ReadonlyMap<string, string> = new Map([...BRAND_FOLD_MAP, ...BRAND_FOLD_STRIPPED.map((c) => [c, ""] as const)]);

/** Forme de comparaison (définition ci-dessus) : sans accents, minuscules ASCII, sans espaces, tirets, apostrophes, points ni traits bas. */
export function foldBrandText(s: string): string {
  let out = "";
  for (const c of s) {
    const mapped = FOLD_LOOKUP.get(c);
    if (mapped !== undefined) out += mapped;
    else if (c >= "A" && c <= "Z") out += c.toLowerCase();
    else out += c;
  }
  return out;
}

/** Forme de stockage : minuscules, rognée, espaces compactés (accents conservés). */
export function normalizeBrandTerm(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

/** Vrai si la requête contient (forme pliée) au moins un terme assez long. */
export function isBrandQuery(query: string, terms: readonly string[]): boolean {
  if (terms.length === 0) return false;
  const q = foldBrandText(query);
  for (const t of terms) {
    const f = foldBrandText(t);
    if (f.length >= BRAND_TERM_MIN_CHARS && q.includes(f)) return true;
  }
  return false;
}

export function sanitizeBrandTerms(input: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of input) {
    if (typeof raw !== "string") continue;
    const term = normalizeBrandTerm(raw);
    if (term.length > BRAND_TERM_MAX_CHARS) continue;
    const folded = foldBrandText(term);
    if (folded.length < BRAND_TERM_MIN_CHARS || seen.has(folded)) continue;
    seen.add(folded);
    out.push(term);
    if (out.length >= BRAND_TERMS_MAX) break;
  }
  return out;
}

/** null si rien n'est enregistré ; JSON illisible ou de mauvaise forme → liste vide. Ne lève jamais. */
export function parseBrandTerms(raw: string | null | undefined): string[] | null {
  if (raw === null || raw === undefined) return null;
  try {
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data) || !data.every((x) => typeof x === "string")) return [];
    return sanitizeBrandTerms(data as string[]);
  } catch {
    return [];
  }
}

/** Liste vide → null (aucun terme) ; sinon JSON du tableau assaini. */
export function serializeBrandTerms(terms: readonly string[]): string | null {
  const clean = sanitizeBrandTerms(terms);
  return clean.length === 0 ? null : JSON.stringify(clean);
}

/** Proposition par défaut : nom du site et premier libellé du domaine (sans « www. » ni extension). */
export function suggestBrandTerms(site: { name: string; domain: string }): string[] {
  const host = site.domain
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
    .split(/[/?#:]/)[0]
    .replace(/^www\./, "");
  const label = (host.split(".")[0] ?? "").replace(/[-_]+/g, " ");
  return sanitizeBrandTerms([site.name, label]);
}
