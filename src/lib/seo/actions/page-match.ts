/**
 * Rapprochement d'un mot-clé et des pages DÉJÀ connues du site (fonctions PURES, aucune lecture en base).
 * Sert à ne pas proposer « Créer un contenu » quand une page du site traite déjà le sujet.
 *
 * Sources de pages, de la plus à la moins sûre :
 *  - « ranked » : la page que Google classe pour ce mot-clé d'après les relevés de positions ; correspondance SÛRE (« proche » si c'est l'accueil) ;
 *  - « audit »  : une page du dernier audit dont l'adresse, le titre ou le titre principal (H1) contient les mots du mot-clé.
 *
 * Règle prudente (hypothèse métier) :
 *  - correspondance « sure » : page classée d'après les relevés, ou page d'audit qui contient TOUS les mots du mot-clé
 *    (hors mots vides) dans son adresse, son titre ou son H1 ;
 *  - correspondance « proche » : au moins 2 mots et au moins la moitié des mots du mot-clé retrouvés (ou un seul mot sur deux,
 *    dans l'adresse seulement) : on garde « Créer un contenu » mais on cite la page proche ;
 *  - sinon aucune. La page d'accueil n'est jamais retenue par l'audit (son titre cite tout le site).
 */
import { textWords } from "./brand";

export interface KnownPage {
  url: string;
  title?: string | null;
  h1?: string | null;
  source: "ranked" | "audit";
}

export type PageMatchLevel = "sure" | "proche";
export interface PageMatch {
  level: PageMatchLevel;
  page: KnownPage;
}

const STOP_WORDS = new Set([
  "le", "la", "les", "un", "une", "des", "du", "de", "d", "l", "et", "ou", "au", "aux", "en", "a", "à", "pour", "par", "sur", "avec", "sans", "dans", "ce", "ces", "cette", "qui", "que", "quoi", "est", "sont", "comment", "quel", "quelle", "quels", "quelles", "ci", "the", "of", "and", "to", "in", "for",
]);

/** Mots utiles d'un texte : sans accent, sans mot vide, pluriel simple retiré (« écoles » → « ecole »). */
export function contentWords(raw: string): string[] {
  const out: string[] = [];
  for (const w of textWords(raw)) {
    if (STOP_WORDS.has(w)) continue;
    const stem = w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w;
    if (!out.includes(stem)) out.push(stem);
  }
  return out;
}

/** Chemin d'une adresse (« /formation-cm1 ») ; « / » si illisible ou vide. */
export function pathOf(url: string): string {
  try {
    const p = new URL(url, "https://exemple.invalid").pathname.replace(/\/+$/, "");
    return p || "/";
  } catch {
    return "/";
  }
}

/** Vrai si l'adresse est celle de la page d'accueil. */
export function isHomeUrl(url: string): boolean {
  return pathOf(url) === "/";
}

function wordSet(parts: readonly (string | null | undefined)[]): Set<string> {
  const set = new Set<string>();
  for (const p of parts) if (p) for (const w of contentWords(p)) set.add(w);
  return set;
}

function matchOne(keywordWords: readonly string[], page: KnownPage): PageMatchLevel | null {
  if (keywordWords.length === 0) return null;
  // Page classée d'après les relevés : sûre, sauf l'accueil (il se classe souvent sur des requêtes générales) : « proche ».
  if (page.source === "ranked") return isHomeUrl(page.url) ? "proche" : "sure";
  if (isHomeUrl(page.url)) return null;
  const slug = wordSet([pathOf(page.url)]);
  const all = wordSet([pathOf(page.url), page.title, page.h1]);
  const found = keywordWords.filter((w) => all.has(w)).length;
  if (found === keywordWords.length) return "sure";
  if (keywordWords.length >= 2 && found * 2 >= keywordWords.length && found >= 2) return "proche";
  if (keywordWords.length === 2 && keywordWords.filter((w) => slug.has(w)).length === 1) return "proche";
  return null;
}

/**
 * Meilleure page du site pour ce mot-clé, ou null. À niveau égal : la page classée avant la page d'audit, puis l'adresse la
 * plus courte, puis l'ordre alphabétique (résultat stable).
 */
export function matchExistingPage(keyword: string, pages: readonly KnownPage[]): PageMatch | null {
  const words = contentWords(keyword);
  let best: { match: PageMatch; rank: number } | null = null as { match: PageMatch; rank: number } | null;
  for (const page of pages) {
    const level = matchOne(words, page);
    if (!level) continue;
    const rank = (level === "sure" ? 0 : 4) + (page.source === "ranked" ? 0 : 2);
    const cur: { match: PageMatch; rank: number } | null = best;
    const better =
      !cur ||
      rank < cur.rank ||
      (rank === cur.rank && (page.url.length < cur.match.page.url.length || (page.url.length === cur.match.page.url.length && page.url < cur.match.page.url)));
    if (better) best = { match: { level, page }, rank };
  }
  return best ? best.match : null;
}

/** Adresse affichée d'une page : son chemin quand elle est sur le site, l'adresse entière sinon. */
export function pageLabel(url: string, domain: string | null | undefined): string {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const own = (domain ?? "").trim().toLowerCase().replace(/^www\./, "");
    return own && host === own ? pathOf(url) : url;
  } catch {
    return url.startsWith("/") ? url : `/${url}`;
  }
}
