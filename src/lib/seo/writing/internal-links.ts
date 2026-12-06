/**
 * Maillage interne CALCULÉ (sans IA) de l'assistant de rédaction : quelles pages du site citer dans un texte, à quel
 * endroit, avec quelle ancre, et quelles pages existantes devraient pointer vers le nouvel article.
 *
 * Module PUR et déterministe : aucun import serveur (ni Prisma, ni `node:*`), utilisable dans le navigateur. La lecture
 * de l'index des pages (dernier audit réussi) est faite par `internal-links-service.ts`. Il réutilise la tokenisation,
 * la lemmatisation légère et les mots vides français de `./scoring` (text.ts, stopwords.ts, sentences.ts, html.ts).
 *
 * UTILISATION
 *   const plan = planInternalLinks(pages, { html, title, keyword, sourceUrl, slug, siteDomain });
 *   plan.outgoing  : OutgoingLinkSuggestion[]  (liens à ajouter DANS le texte, au plus 10, triés par score)
 *   plan.incoming  : IncomingLinkSuggestion[]  (pages existantes qui devraient pointer vers l'article, au plus 10)
 *   plan.knownUrls : string[]                  (URL indexables de l'index, pour le contrôle SEO « liens internes »)
 *   insertLinkInHtml(html, plan.outgoing[0])   // HTML avec <a href="url">ancre</a> inséré, ou null
 *
 * EXCLUSIONS STRICTES (`pageExclusionReason`) : une page n'est JAMAIS proposée (ni en lien sortant, ni comme source d'un
 * lien entrant, ni dans `knownUrls`) si elle est : en erreur (code absent, >= 400 ou 1xx, erreur de lecture), redirigée
 * (code 3xx, chaîne de redirections non vide ou adresse finale différente), bloquée par robots.txt, non indexable,
 * canonique vers une autre adresse, ou non HTML. Pour les liens sortants s'ajoutent : la page du document lui-même
 * (`sourceUrl`, ou dernier segment du chemin égal au `slug`) et toute page déjà liée dans le texte (lien `<a href>` vers
 * le domaine du site, relatif ou absolu).
 *
 * SCORE DE PERTINENCE (0 à 100)
 *  - Champs de la page = lemmes de contenu (mots vides retirés) de : titre et H1 (la partie après « | », « – » ou « - »
 *    est ignorée : c'est la marque), chaque mot-clé suivi rattaché à la page, et la méta-description.
 *  - Lien sortant : crédit de chaque lemme dans le document = 1 s'il figure dans le titre, le mot-clé ou un intertitre ;
 *    0,85 s'il apparaît au moins deux fois dans le corps ; 0,55 une fois ; 0 sinon. Couverture d'un champ = crédit moyen
 *    de ses lemmes. Base = 100 × (0,8 × meilleure couverture parmi titre, H1 et mots-clés suivis + 0,2 × couverture de la
 *    méta-description) : le titre, le H1 et les mots-clés suivis pèsent quatre fois plus que la méta-description.
 *  - Lien entrant : base = 100 × (0,65 × couverture des lemmes du mot-clé cible (poids 2) et du titre du document
 *    (poids 1) par la page + 0,35 × part des termes de la page qui sont ceux du document ; poids d'un terme de la page :
 *    3 pour le titre, le H1 et les mots-clés suivis, 1 pour la méta-description). Crédit de la
 *    couverture : 1 si le lemme est dans le titre, le H1 ou un mot-clé suivi de la page, 0,5 s'il n'est que dans la
 *    méta-description. Au moins un lemme du mot-clé cible (à défaut du titre) doit être dans les termes forts.
 *  - Bonus léger de maillage (au plus 6 points) : 0,04 × linkRank (0 à 100, au plus 4) + log10(1 + inlinks) (au plus 2).
 *    Il ne sert qu'à départager : le seuil porte sur la base seule.
 *  - Seuil minimal : `MIN_RELEVANCE_SCORE` (30) sur la base. Note finale = arrondi(min(100, base + bonus)).
 *
 * ANCRES (liens sortants). Le passage est une phrase d'un paragraphe `<p>` ou d'un élément de liste `<li>` (jamais d'un
 * titre, jamais à l'intérieur d'un lien existant). L'ancre est une sous-chaîne EXACTE de cette phrase (casse et accents
 * conservés) de 1 à 6 mots dont les lemmes de contenu forment, dans l'ordre, soit un mot-clé suivi de la page (de
 * préférence), soit un groupe de 2 à 6 lemmes consécutifs du titre ou du H1 (un titre d'un seul lemme peut servir
 * seul). Deux suggestions n'ont jamais la même ancre (texte normalisé ou mêmes lemmes), l'ancre n'est jamais composée
 * uniquement de lemmes du mot-clé cible du document (cannibalisation), une phrase reçoit au plus un lien, une page au
 * plus une suggestion. Les pages sont traitées par score décroissant (puis URL) et chacune prend sa meilleure ancre
 * encore libre : mot-clé suivi d'abord, puis ancre longue, puis première position dans le texte. Seules sont gardées les
 * suggestions que `insertLinkInHtml` sait réellement insérer dans le HTML fourni.
 *
 * PASSAGES INTERDITS. Jamais de passage situé dans un titre : bloc `<h1>` à `<h6>`, ligne Markdown commençant par `#`
 * (texte brut), ni dans le titre du document (champ `title`, même absent du corps) : une phrase du corps qui est ce
 * titre, ou qui en est un extrait, est écartée, tout comme une phrase identique à un titre du corps.
 * ANCRES SANS SENS. Une ancre doit contenir au moins un mot porteur de sens (`isMeaningfulAnchor`) : ni mot outil
 * (de, la, en, à, pour…), ni nombre ou année, ni nom propre isolé (mot en majuscule initiale sans voisin en majuscule
 * dans l'ancre : un lieu comme « Abidjan »). « Abidjan en 2026 » est donc écartée, « prix des loyers » acceptée.
 * Exceptions : la majuscule du premier mot d'une phrase n'est pas lue comme un nom propre (sauf si l'ancre contient un
 * nombre) ; un mot à majuscule interne (« WordPress ») est accepté ; un nom propre isolé, avec ou sans article
 * (« Cocody », « Le Plateau »), est accepté s'il est tout un mot-clé suivi ou tout le titre / H1 de la page cible
 * (comparaison sans casse, accents ni articles). Une ancre faite seulement de noms propres (« Côte d'Ivoire », « Burkina
 * Faso ») n'est proposée que si elle désigne la page cible : tout un mot-clé suivi ou tout le titre / H1 (ou une partie
 * du titre), ou au moins la moitié des mots porteurs du titre / H1 nettoyé ; une ancre mixte (« gestion scolaire en
 * Côte d'Ivoire ») reste acceptée. Hors de ces cas, règle prudente : en cas de doute, écartée.
 *
 * LOCALISATION. `blockIndex` est le numéro du bloc (même numérotation que `parseContent` / les blocs TipTap),
 * `blockOffset` la position de l'ancre dans le texte de ce bloc (UTF-16), `passageOffset` celle de la phrase, `anchorOffset`
 * celle de l'ancre dans la phrase. Si le texte a bougé, `insertLinkInHtml` retrouve la phrase par recherche de son texte.
 */
import { parseContent } from "./scoring/html";
import { normalizeText, normalizeWord } from "./scoring/normalize";
import { splitSentences } from "./scoring/sentences";
import { isStopword, contentLemmas, tokenizeWords, wordLemmas } from "./scoring/text";

/* -------------------------------------------------------------------------- */
/* Constantes                                                                  */
/* -------------------------------------------------------------------------- */

/** Nombre maximal de suggestions de chaque sens. */
export const MAX_LINK_SUGGESTIONS = 10;
/** Seuil minimal de la base de pertinence (0 à 100) : en dessous, la page n'est pas proposée. */
export const MIN_RELEVANCE_SCORE = 30;
/** Une ancre compte au plus 6 mots. */
export const MAX_ANCHOR_WORDS = 6;
/** Une ancre fait au moins 4 caractères. */
export const MIN_ANCHOR_CHARS = 4;
/** Pages examinées pour trouver une ancre (les mieux notées d'abord) : borne de calcul. */
const MAX_PAGES_TRIED = 300;

const TITLE_WEIGHT = 3;
const KEYWORD_WEIGHT = 3;
const META_WEIGHT = 1;
const BONUS_MAX = 6;
const BONUS_LINKRANK_MAX = 4;
const BONUS_INLINKS_MAX = 2;
const MAX_ANCHOR_VARIANT_TITLE = 80;

/* -------------------------------------------------------------------------- */
/* Types                                                                       */
/* -------------------------------------------------------------------------- */

/** Une page de l'index (ligne `AuditPage` du dernier audit réussi + mots-clés suivis rattachés). */
export interface LinkIndexPage {
  url: string;
  finalUrl: string | null;
  title: string | null;
  h1: string | null;
  metaDescription: string | null;
  inlinks: number;
  /** Score de lien interne, 0 à 100 ; null = non calculé. */
  linkRank: number | null;
  indexable: boolean;
  statusCode: number | null;
  /** Adresses des sauts de redirection ; vide = aucune redirection. */
  redirectChain: readonly string[];
  canonical: string | null;
  fetchError: string | null;
  blockedByRobots: boolean;
  /** Type de contenu ; null ou vide = inconnu (traité comme HTML). */
  contentType?: string | null;
  /** Mots-clés suivis (SeoKeyword.query) dont la page cible est celle-ci. */
  keywords: readonly string[];
}

export type PageExclusionReason = "error" | "redirect" | "blocked" | "not_indexable" | "canonical_elsewhere" | "not_html";

/** Le document en cours de rédaction. */
export interface LinkDocument {
  /** HTML courant de l'éditeur (ou texte brut). */
  html: string;
  /** Titre (H1) du document ; vide : premier H1 du contenu. */
  title: string;
  /** Mot-clé cible ; vide si aucun. */
  keyword: string;
  /** Page optimisée par le document, le cas échéant (le document ne se cite pas lui-même). */
  sourceUrl?: string | null;
  /** Slug du document : la page dont le dernier segment de chemin est ce slug est le document lui-même. */
  slug?: string | null;
  /** Domaine du site (« exemple.fr » ou URL), pour reconnaître les liens internes et résoudre les liens relatifs. */
  siteDomain: string;
}

/** Lien à AJOUTER dans le texte. */
export interface OutgoingLinkSuggestion {
  /** Page cible (adresse de l'audit, absolue). */
  url: string;
  /** Titre de la page (à défaut H1, à défaut adresse). */
  title: string;
  /** Pertinence, 0 à 100. */
  score: number;
  /** Texte du lien : sous-chaîne exacte du passage. */
  anchor: string;
  /** Phrase du texte qui contient l'ancre. */
  passage: string;
  /** Numéro du bloc (paragraphe ou élément de liste) qui contient la phrase. */
  blockIndex: number;
  /** Début de l'ancre dans le texte du bloc (UTF-16). */
  blockOffset: number;
  /** Début de la phrase dans le texte du bloc. */
  passageOffset: number;
  /** Début de l'ancre dans la phrase : `passage.slice(anchorOffset, anchorOffset + anchor.length) === anchor`. */
  anchorOffset: number;
  /** Vrai si l'ancre reprend un mot-clé suivi de la page, faux si elle vient du titre ou du H1. */
  fromTrackedKeyword: boolean;
}

export type IncomingReasonCode = "title" | "keyword";

/** Page existante qui devrait pointer VERS le nouvel article. */
export interface IncomingLinkSuggestion {
  /** Page source du lien (adresse de l'audit). */
  url: string;
  title: string;
  score: number;
  /** Ancre suggérée (variante du mot-clé cible ou du titre du document). */
  anchor: string;
  /** Toutes les variantes d'ancre possibles (la première est le mot-clé cible). */
  anchorAlternatives: string[];
  /** Raison, en français. */
  reason: string;
  reasonCode: IncomingReasonCode;
  inlinks: number;
}

export interface InternalLinkPlan {
  outgoing: OutgoingLinkSuggestion[];
  incoming: IncomingLinkSuggestion[];
  /** Adresses des pages indexables de l'index (contrôle SEO « liens internes »). */
  knownUrls: string[];
  /** Pages de l'index déjà liées dans le texte (écartées des liens sortants). */
  alreadyLinkedUrls: string[];
}

/* -------------------------------------------------------------------------- */
/* Adresses                                                                    */
/* -------------------------------------------------------------------------- */

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const TRACKING_PARAM = /^(utm_|fbclid$|gclid$|msclkid$|mc_cid$|mc_eid$|_ga$)/i;

function domainOf(value: string | null | undefined): string {
  let host = (value ?? "").trim();
  host = host.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/^\/\//, "");
  host = host.split(/[/?#]/)[0] ?? "";
  const at = host.lastIndexOf("@");
  if (at >= 0) host = host.slice(at + 1);
  host = host.replace(/:\d*$/, "").toLowerCase().replace(/\.$/, "");
  return host.startsWith("www.") ? host.slice(4) : host;
}

/**
 * Clé de comparaison d'une adresse : sans protocole, sans « www. », sans fragment, sans barre finale, paramètres de suivi
 * (utm_*, fbclid, gclid…) retirés. Une adresse relative est résolue sur `siteDomain` ; null si elle ne peut l'être, ou si
 * ce n'est pas du http(s) (mailto:, tel:, ancre seule…). La casse du chemin est conservée.
 */
export function urlKey(raw: string, siteDomain?: string): string | null {
  const value = (raw ?? "").trim();
  if (value === "" || value.startsWith("#")) return null;
  let url: URL;
  try {
    if (SCHEME.test(value)) url = new URL(value);
    else if (value.startsWith("//")) url = new URL(`https:${value}`);
    else {
      const host = domainOf(siteDomain);
      if (host === "") return null;
      url = new URL(value, `https://${host}/`);
    }
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
  const path = url.pathname.replace(/\/+$/, "");
  const kept = url.search
    .slice(1)
    .split("&")
    .filter((pair) => pair !== "" && !TRACKING_PARAM.test(pair.split("=")[0] ?? ""));
  return `${host}${path}${kept.length > 0 ? `?${kept.join("&")}` : ""}`;
}

/* -------------------------------------------------------------------------- */
/* Exclusions                                                                  */
/* -------------------------------------------------------------------------- */

/** Raison pour laquelle la page ne doit jamais être liée ou servir de source ; null si elle est utilisable. */
export function pageExclusionReason(page: LinkIndexPage): PageExclusionReason | null {
  if (page.fetchError) return "error";
  if (page.statusCode == null || page.statusCode < 200 || page.statusCode >= 400) return "error";
  if (page.statusCode >= 300) return "redirect";
  if (page.redirectChain.length > 0) return "redirect";
  const own = urlKey(page.url);
  if (page.finalUrl && own !== null && urlKey(page.finalUrl) !== own) return "redirect";
  if (page.blockedByRobots) return "blocked";
  if (!page.indexable) return "not_indexable";
  if (page.canonical && page.canonical.trim() !== "") {
    const canonical = urlKey(page.canonical, domainOf(page.url));
    if (canonical !== null && own !== null && canonical !== own) return "canonical_elsewhere";
  }
  const type = (page.contentType ?? "").trim().toLowerCase();
  if (type !== "" && !type.includes("html")) return "not_html";
  return null;
}

/** Adresses des pages indexables de l'index (aucune exclusion), dans l'ordre de l'index, sans doublon. */
export function knownInternalUrls(pages: readonly LinkIndexPage[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const page of pages) {
    if (pageExclusionReason(page) !== null) continue;
    const key = urlKey(page.url);
    if (key === null || seen.has(key)) continue;
    seen.add(key);
    out.push(page.url);
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* Termes                                                                      */
/* -------------------------------------------------------------------------- */

const TITLE_SPLIT = /\s+[|–—]\s+|\s+-\s+/;

/** Titre sans la marque : « Assurance auto | MonSite » donne « Assurance auto ». */
function cleanTitle(text: string | null | undefined): string {
  const value = (text ?? "").trim();
  const first = value.split(TITLE_SPLIT)[0]?.trim() ?? "";
  return first !== "" && contentLemmas(first).length > 0 ? first : value;
}

function lemmaKey(lemmas: readonly string[]): string {
  return lemmas.join(" ");
}

function normalizeAnchor(text: string): string {
  return normalizeWord(text).replace(/[\u00a0\u202f\s]+/g, " ").trim();
}

interface PageTerms {
  /** Lemmes (sans doublon) de chaque champ fort : titre, H1, un par mot-clé suivi. */
  fields: string[][];
  /** Lemmes (sans doublon) de la méta-description. */
  metaList: string[];
  weights: Map<string, number>;
  /** Lemmes du titre, du H1 et des mots-clés suivis. */
  strong: Set<string>;
  /** Lemmes du titre et du H1 seulement. */
  titleLemmas: Set<string>;
  keywordLemmas: Set<string>;
  metaLemmas: Set<string>;
}

function raise(map: Map<string, number>, lemma: string, weight: number): void {
  if ((map.get(lemma) ?? 0) < weight) map.set(lemma, weight);
}

function pageTerms(page: LinkIndexPage): PageTerms {
  const weights = new Map<string, number>();
  const strong = new Set<string>();
  const titleLemmas = new Set<string>();
  const keywordLemmas = new Set<string>();
  const metaLemmas = new Set<string>();
  const fields: string[][] = [];
  for (const text of [cleanTitle(page.title), cleanTitle(page.h1)]) {
    const own = new Set(contentLemmas(text));
    if (own.size > 0) fields.push([...own]);
    for (const lemma of own) {
      raise(weights, lemma, TITLE_WEIGHT);
      strong.add(lemma);
      titleLemmas.add(lemma);
    }
  }
  for (const keyword of page.keywords) {
    const own = new Set(contentLemmas(keyword));
    if (own.size > 0) fields.push([...own]);
    for (const lemma of own) {
      raise(weights, lemma, KEYWORD_WEIGHT);
      strong.add(lemma);
      keywordLemmas.add(lemma);
    }
  }
  for (const lemma of contentLemmas(page.metaDescription ?? "")) {
    raise(weights, lemma, META_WEIGHT);
    metaLemmas.add(lemma);
  }
  return { fields, metaList: [...metaLemmas], weights, strong, titleLemmas, keywordLemmas, metaLemmas };
}

function linkBonus(page: LinkIndexPage): number {
  const rank = Math.min(BONUS_LINKRANK_MAX, Math.max(0, page.linkRank ?? 0) * 0.04);
  const inlinks = Math.min(BONUS_INLINKS_MAX, Math.log10(1 + Math.max(0, page.inlinks)));
  return Math.min(BONUS_MAX, rank + inlinks);
}

function finalScore(base: number, page: LinkIndexPage): number {
  return Math.round(Math.min(100, base + linkBonus(page)));
}

/* -------------------------------------------------------------------------- */
/* Document                                                                    */
/* -------------------------------------------------------------------------- */

const LINK_OPEN = "\uE000";
const LINK_CLOSE = "\uE001";
const ANCHOR_OPEN_TAG = /<a\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
const ANCHOR_CLOSE_TAG = /<\/a\s*>/gi;

interface Span {
  start: number;
  end: number;
}

interface DocSentence {
  blockIndex: number;
  /** Début de la phrase dans le texte du bloc. */
  blockOffset: number;
  text: string;
  /** Plages de liens existants, relatives à la phrase. */
  linked: Span[];
}

interface Occurrence {
  sentence: number;
  /** Positions dans la phrase. */
  start: number;
  end: number;
  lemmaCount: number;
  lemmas: string[];
}

interface DocContext {
  title: string;
  keywordLemmas: string[];
  keywordSet: Set<string>;
  titleLemmas: string[];
  /** Crédit de présence de chaque lemme dans le document (voir l'en-tête). */
  credit: (lemma: string) => number;
  sentences: DocSentence[];
  /** Fenêtres de 1 à 6 lemmes de chaque phrase : clé de lemmes vers occurrences. */
  windows: Map<string, Occurrence[]>;
  linkedKeys: Set<string>;
  selfKey: string | null;
  slug: string;
  siteDomain: string;
  html: string;
}

/** Retire les marques de liens du texte d'un bloc et renvoie le texte nu et les plages de liens. */
function stripLinkMarks(text: string): { clean: string; linked: Span[] } {
  let clean = "";
  const linked: Span[] = [];
  let openAt = -1;
  for (const ch of text) {
    if (ch === LINK_OPEN) {
      if (openAt < 0) openAt = clean.length;
    } else if (ch === LINK_CLOSE) {
      if (openAt >= 0) {
        if (clean.length > openAt) linked.push({ start: openAt, end: clean.length });
        openAt = -1;
      }
    } else clean += ch;
  }
  if (openAt >= 0 && clean.length > openAt) linked.push({ start: openAt, end: clean.length });
  return { clean, linked };
}

/** Texte comparable : minuscules, sans accent, ponctuation et espaces compressés en une espace. */
function comparable(text: string): string {
  return normalizeText(text).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** Ligne Markdown de titre (« # Titre » à « ###### Titre ») : texte brut qui reprend la syntaxe Markdown. */
const MARKDOWN_HEADING = /^\s{0,3}#{1,6}(?:\s|$)/;

const ELISION_PREFIX = /^(?:[ldjmtscn]|qu|jusqu|lorsqu|puisqu|quoiqu)['’]/i;

const ARTICLES = new Set(["le", "la", "les", "l", "un", "une", "des", "du", "de", "d", "au", "aux"]);

/** Contexte de la page cible et de la place de l'ancre, pour juger un nom propre isolé. */
export interface AnchorContext {
  /** Page cible : titre, H1 et mots-clés suivis. */
  target?: { title?: string | null; h1?: string | null; keywords?: readonly string[] };
  /** L'ancre commence la phrase : sa majuscule initiale n'indique alors pas un nom propre. */
  atSentenceStart?: boolean;
}

/** Texte comparable sans casse, accents, ponctuation ni articles (« Le Plateau » = « plateau »). */
function withoutArticles(text: string): string {
  return comparable(text.replace(/\b[ldjmtsc]['’]/gi, " "))
    .split(" ")
    .filter((w) => w !== "" && !ARTICLES.has(w))
    .join(" ");
}

function targetNames(target: NonNullable<AnchorContext["target"]>): Set<string> {
  const names = new Set<string>();
  const add = (raw: string | null | undefined) => {
    const key = raw ? withoutArticles(raw) : "";
    if (key !== "") names.add(key);
  };
  for (const kw of target.keywords ?? []) add(kw);
  for (const title of [target.title, target.h1]) {
    add(title);
    for (const part of (title ?? "").split(/\s[|\-–—]\s/)) add(part);
  }
  return names;
}

/**
 * Une ancre a-t-elle du sens ? Oui si elle contient au moins un mot qui n'est ni un mot outil, ni un nombre ou une
 * année, ni un nom propre isolé (majuscule initiale sans voisin en majuscule dans l'ancre, par exemple un lieu).
 * Exceptions : la majuscule du premier mot d'une phrase n'est pas lue comme un nom propre (sauf si l'ancre contient un
 * nombre) ; un mot à majuscule interne (« WordPress ») est porteur de sens ; un nom propre isolé, précédé ou non d'un
 * article (« Le Plateau »), est accepté quand il forme tout un mot-clé suivi ou tout le titre / H1 de la page cible.
 * Ancre faite UNIQUEMENT de noms propres (« Côte d'Ivoire », « Burkina Faso », « Search Console ») : quand la page
 * cible est connue, elle n'est acceptée que si elle désigne vraiment la page, soit parce qu'elle forme tout un
 * mot-clé suivi, tout le titre / H1 ou toute une partie du titre (exception ci-dessus), soit parce qu'elle couvre au
 * moins la moitié des mots porteurs du titre ou du H1 nettoyé (« Search Console » vers « Guide Search Console » : oui ;
 * « Côte d'Ivoire » vers « Logiciel de gestion scolaire en Côte d'Ivoire » : non, un simple lieu ne dit rien de la page).
 * En début de phrase, le premier mot porteur est ambigu : il ne compte pas comme preuve de nom propre, mais l'ancre est
 * « faite de noms propres » dès qu'un autre de ses mots porteurs a une majuscule et qu'aucun n'est en minuscule
 * (« Côte d'Ivoire » en tête de phrase suit donc la règle de couverture ; « Logiciel » seul, non).
 * Une ancre mixte (« gestion scolaire en Côte d'Ivoire », « logiciel EcoleDigitale ») reste acceptée. Sans page cible
 * dans le contexte, cette règle de couverture ne s'applique pas.
 * Prudent : « Abidjan en 2026 », « en 2026 », « de la » sont refusées ; « prix des loyers » acceptée.
 */
export function isMeaningfulAnchor(anchor: string, context: AnchorContext = {}): boolean {
  const tokens = tokenizeWords(anchor);
  const words = tokens.map((t) => {
    const text = t.text.replace(ELISION_PREFIX, "");
    const first = text.charAt(0);
    const hasLetters = text !== text.toLowerCase() || text !== text.toUpperCase();
    return {
      key: normalizeWord(text),
      digits: /\d/.test(text),
      capital: first !== "" && first === first.toUpperCase() && first !== first.toLowerCase(),
      innerCapital: hasLetters && /\p{Ll}\p{Lu}/u.test(text),
    };
  });
  const isFiller = (w: (typeof words)[number]) => w.key === "" || w.digits || isStopword(w.key);
  const anyDigits = words.some((w) => w.digits);
  const firstContent = words.findIndex((w) => !isFiller(w));
  const named = context.target ? targetNames(context.target).has(withoutArticles(anchor)) : false;
  const sentenceStartWord = (i: number) =>
    context.atSentenceStart === true && i === firstContent && !anyDigits && words.slice(0, i).every(isFiller);
  const meaningful = words.some((w, i) => {
    if (isFiller(w)) return false;
    if (!w.capital || w.innerCapital) return true;
    if (sentenceStartWord(i)) return true;
    if (named) return true;
    // Majuscule : porteur de sens seulement s'il est collé à un autre mot en majuscule (« Gestion Locative »).
    const next = words[i + 1];
    const prev = words[i - 1];
    return (next !== undefined && !isFiller(next) && next.capital) || (prev !== undefined && !isFiller(prev) && prev.capital);
  });
  if (!meaningful || named || !context.target) return meaningful;
  // Ancre faite seulement de noms propres : elle doit désigner la page cible.
  // En début de phrase, le premier mot porteur est ambigu : il ne prouve rien, mais ne prouve pas le contraire.
  const allCapitalised = words.every((w) => isFiller(w) || (w.capital && !w.innerCapital));
  const hasUnambiguousProper = words.some((w, i) => !isFiller(w) && !sentenceStartWord(i));
  const allProper = allCapitalised && hasUnambiguousProper;
  if (!allProper) return true;
  return coversTargetTitle(anchor, context.target);
}

/** L'ancre couvre-t-elle au moins la moitié des mots porteurs (lemmes de contenu) du titre ou du H1 nettoyé de la cible ? */
function coversTargetTitle(anchor: string, target: NonNullable<AnchorContext["target"]>): boolean {
  const anchorLemmas = new Set(contentLemmas(anchor));
  for (const text of [cleanTitle(target.title), cleanTitle(target.h1)]) {
    const lemmas = [...new Set(contentLemmas(text))];
    if (lemmas.length === 0) continue;
    const covered = lemmas.filter((l) => anchorLemmas.has(l)).length;
    if (covered * 2 >= lemmas.length) return true;
  }
  return false;
}

function overlaps(spans: readonly Span[], start: number, end: number): boolean {
  for (const span of spans) if (start < span.end && end > span.start) return true;
  return false;
}

function buildDocContext(doc: LinkDocument): DocContext {
  const plain = parseContent(doc.html ?? "");
  const marked = parseContent((doc.html ?? "").replace(ANCHOR_OPEN_TAG, (tag) => tag + LINK_OPEN).replace(ANCHOR_CLOSE_TAG, (tag) => LINK_CLOSE + tag));
  // Les marques ne doivent changer ni le nombre de blocs ni leur texte ; sinon on renonce à la position des liens (la
  // vérification d'insertion écarte alors toute ancre déjà liée).
  let blocksWithLinks: { index: number; kind: string; text: string; linked: Span[] }[] = plain.blocks.map((b) => ({ index: b.index, kind: b.kind, text: b.text, linked: [] }));
  if (marked.blocks.length === plain.blocks.length) {
    const stripped = marked.blocks.map((b) => stripLinkMarks(b.text));
    if (stripped.every((s, i) => s.clean === plain.blocks[i]?.text)) {
      blocksWithLinks = plain.blocks.map((b, i) => ({ index: b.index, kind: b.kind, text: b.text, linked: stripped[i]?.linked ?? [] }));
    }
  }

  const firstH1 = plain.blocks.find((b) => b.kind === "h1" && b.text.trim() !== "")?.text.trim() ?? "";
  const title = (doc.title ?? "").trim() !== "" ? doc.title.trim() : firstH1;
  const keywordLemmas = contentLemmas(doc.keyword ?? "");
  const titleLemmas = contentLemmas(title);

  const strongDoc = new Set<string>([...keywordLemmas, ...titleLemmas]);
  const tf = new Map<string, number>();
  for (const block of blocksWithLinks) {
    const heading = block.kind.length === 2 && block.kind[0] === "h";
    for (const lemma of contentLemmas(block.text)) {
      if (heading) strongDoc.add(lemma);
      else tf.set(lemma, (tf.get(lemma) ?? 0) + 1);
    }
  }
  const credit = (lemma: string): number => {
    if (strongDoc.has(lemma)) return 1;
    const count = tf.get(lemma) ?? 0;
    return count >= 2 ? 0.85 : count === 1 ? 0.55 : 0;
  };

  // Titres à ne jamais utiliser comme passage : titre du document et titres du corps.
  const headingKeys = new Set<string>();
  for (const block of blocksWithLinks) if (block.kind.length === 2 && block.kind[0] === "h") headingKeys.add(comparable(block.text));
  const docTitleKey = comparable(doc.title ?? "");
  headingKeys.delete("");
  const isTitleSentence = (text: string): boolean => {
    const key = comparable(text);
    return key !== "" && (headingKeys.has(key) || (docTitleKey !== "" && (docTitleKey === key || (key.split(" ").length >= 3 && docTitleKey.includes(key)))));
  };

  const sentences: DocSentence[] = [];
  const windows = new Map<string, Occurrence[]>();
  for (const block of blocksWithLinks) {
    if (block.kind !== "p" && block.kind !== "li") continue;
    if (MARKDOWN_HEADING.test(block.text)) continue;
    for (const span of splitSentences(block.text)) {
      const text = block.text.slice(span.start, span.end);
      if (isTitleSentence(text)) continue;
      const linked = block.linked
        .filter((l) => l.start < span.end && l.end > span.start)
        .map((l) => ({ start: Math.max(l.start, span.start) - span.start, end: Math.min(l.end, span.end) - span.start }));
      const sentenceIndex = sentences.length;
      sentences.push({ blockIndex: block.index, blockOffset: span.start, text, linked });
      indexWindows(sentenceIndex, text, linked, windows);
    }
  }

  const linkedKeys = new Set<string>();
  for (const link of plain.links) {
    const key = urlKey(link.href, doc.siteDomain);
    if (key !== null) linkedKeys.add(key);
  }

  const selfKey = doc.sourceUrl ? urlKey(doc.sourceUrl, doc.siteDomain) : null;
  return {
    title,
    keywordLemmas,
    keywordSet: new Set(keywordLemmas),
    titleLemmas,
    credit,
    sentences,
    windows,
    linkedKeys,
    selfKey,
    slug: (doc.slug ?? "").trim().toLowerCase(),
    siteDomain: doc.siteDomain,
    html: doc.html ?? "",
  };
}

const ELISION = /^(?:[ldjmtscn]|qu|jusqu|lorsqu|puisqu|quoiqu)['’](?=[\p{L}\p{N}])/iu;

/** Longueur de l'élision en tête d'un mot (« l'assurance » : 2) : l'ancre ne la reprend pas. */
function elisionLength(word: string): number {
  return ELISION.exec(word)?.[0].length ?? 0;
}

function indexWindows(sentenceIndex: number, text: string, linked: readonly Span[], windows: Map<string, Occurrence[]>): void {
  const tokens = tokenizeWords(text);
  const seq: { lemma: string; token: number }[] = [];
  tokens.forEach((token, tokenIndex) => {
    for (const lemma of wordLemmas(token.text)) seq.push({ lemma, token: tokenIndex });
  });
  for (let a = 0; a < seq.length; a++) {
    for (let len = 1; len <= MAX_ANCHOR_WORDS && a + len <= seq.length; len++) {
      const first = seq[a]!;
      const last = seq[a + len - 1]!;
      if (last.token - first.token + 1 > MAX_ANCHOR_WORDS) break;
      const start = tokens[first.token]!.start + (a === 0 || seq[a - 1]!.token !== first.token ? elisionLength(tokens[first.token]!.text) : 0);
      const end = tokens[last.token]!.end;
      if (end - start < MIN_ANCHOR_CHARS) continue;
      if (overlaps(linked, start, end)) continue;
      const lemmas = seq.slice(a, a + len).map((s) => s.lemma);
      const key = lemmaKey(lemmas);
      let list = windows.get(key);
      if (!list) windows.set(key, (list = []));
      list.push({ sentence: sentenceIndex, start, end, lemmaCount: len, lemmas });
    }
  }
}

function isSelf(page: LinkIndexPage, ctx: DocContext): boolean {
  const key = urlKey(page.url);
  if (key === null) return false;
  if (ctx.selfKey !== null && key === ctx.selfKey) return true;
  if (ctx.slug !== "") {
    const segments = key.split("?")[0]!.split("/");
    if ((segments[segments.length - 1] ?? "").toLowerCase() === ctx.slug && segments.length > 1) return true;
  }
  return false;
}

/* -------------------------------------------------------------------------- */
/* Liens sortants                                                              */
/* -------------------------------------------------------------------------- */

interface Scored {
  page: LinkIndexPage;
  terms: PageTerms;
  base: number;
  score: number;
}

/** Poids de la meilleure couverture (titre, H1, mot-clé suivi) et de la méta-description dans la base sortante. */
const FIELD_SHARE = 0.8;
const META_SHARE = 0.2;

function meanCredit(lemmas: readonly string[], ctx: DocContext): number {
  if (lemmas.length === 0) return 0;
  let sum = 0;
  for (const lemma of lemmas) sum += ctx.credit(lemma);
  return sum / lemmas.length;
}

/** Base de pertinence (0 à 100, sans bonus) d'une page pour le document ; 0 si aucun champ fort n'est repris. */
function outgoingBase(terms: PageTerms, ctx: DocContext): number {
  let best = 0;
  for (const field of terms.fields) best = Math.max(best, meanCredit(field, ctx));
  if (best === 0) return 0;
  return 100 * (FIELD_SHARE * best + META_SHARE * meanCredit(terms.metaList, ctx));
}

/** Variantes d'ancre possibles d'une page : mots-clés suivis d'abord, puis groupes du titre et du H1. */
function pagePhrases(page: LinkIndexPage): Map<string, boolean> {
  const phrases = new Map<string, boolean>();
  for (const keyword of page.keywords) {
    const lemmas = contentLemmas(keyword);
    if (lemmas.length >= 1 && lemmas.length <= MAX_ANCHOR_WORDS) phrases.set(lemmaKey(lemmas), true);
  }
  for (const text of [cleanTitle(page.title), cleanTitle(page.h1)]) {
    const lemmas = contentLemmas(text);
    if (lemmas.length === 1) {
      if (!phrases.has(lemmas[0]!)) phrases.set(lemmas[0]!, false);
      continue;
    }
    for (let len = 2; len <= MAX_ANCHOR_WORDS; len++) {
      for (let a = 0; a + len <= lemmas.length; a++) {
        const key = lemmaKey(lemmas.slice(a, a + len));
        if (!phrases.has(key)) phrases.set(key, false);
      }
    }
  }
  return phrases;
}

interface Candidate {
  occurrence: Occurrence;
  tracked: boolean;
  rank: number;
}

function candidatesFor(page: LinkIndexPage, ctx: DocContext): Candidate[] {
  const out: Candidate[] = [];
  for (const [key, tracked] of pagePhrases(page)) {
    const occurrences = ctx.windows.get(key);
    if (!occurrences) continue;
    for (const occurrence of occurrences) {
      // Cannibalisation : jamais une ancre faite seulement du mot-clé cible du document.
      if (ctx.keywordSet.size > 0 && occurrence.lemmas.every((l) => ctx.keywordSet.has(l))) continue;
      out.push({ occurrence, tracked, rank: (tracked ? 4 : 2) + occurrence.lemmaCount });
    }
  }
  out.sort((a, b) => b.rank - a.rank || a.occurrence.sentence - b.occurrence.sentence || a.occurrence.start - b.occurrence.start);
  return out;
}

/** Liens à ajouter dans le texte (voir l'en-tête du fichier pour les règles). */
export function suggestOutgoingLinks(pages: readonly LinkIndexPage[], doc: LinkDocument, max = MAX_LINK_SUGGESTIONS): OutgoingLinkSuggestion[] {
  return outgoingFrom(pages, buildDocContext(doc), max);
}

function outgoingFrom(pages: readonly LinkIndexPage[], ctx: DocContext, max: number): OutgoingLinkSuggestion[] {
  const seenPages = new Set<string>();
  const scored: Scored[] = [];
  for (const page of pages) {
    if (pageExclusionReason(page) !== null) continue;
    const key = urlKey(page.url);
    if (key === null || seenPages.has(key) || ctx.linkedKeys.has(key) || isSelf(page, ctx)) continue;
    seenPages.add(key);
    const terms = pageTerms(page);
    const base = outgoingBase(terms, ctx);
    if (base < MIN_RELEVANCE_SCORE) continue;
    scored.push({ page, terms, base, score: finalScore(base, page) });
  }
  scored.sort((a, b) => b.score - a.score || (a.page.url < b.page.url ? -1 : a.page.url > b.page.url ? 1 : 0));

  const usedSentences = new Set<number>();
  const usedAnchors = new Set<string>();
  const out: OutgoingLinkSuggestion[] = [];
  for (const entry of scored.slice(0, MAX_PAGES_TRIED)) {
    if (out.length >= max) break;
    for (const candidate of candidatesFor(entry.page, ctx)) {
      const { occurrence } = candidate;
      if (usedSentences.has(occurrence.sentence)) continue;
      const sentence = ctx.sentences[occurrence.sentence]!;
      const anchor = sentence.text.slice(occurrence.start, occurrence.end);
      const atSentenceStart = /^[^\p{L}\p{N}]*$/u.test(sentence.text.slice(0, occurrence.start));
      const target = { title: entry.page.title, h1: entry.page.h1, keywords: entry.page.keywords };
      if (!isMeaningfulAnchor(anchor, { target, atSentenceStart })) continue;
      const normalized = normalizeAnchor(anchor);
      const lemmas = lemmaKey(occurrence.lemmas);
      if (usedAnchors.has(normalized) || usedAnchors.has(`lemmes:${lemmas}`)) continue;
      const suggestion: OutgoingLinkSuggestion = {
        url: entry.page.url,
        title: entry.page.title?.trim() || entry.page.h1?.trim() || entry.page.url,
        score: entry.score,
        anchor,
        passage: sentence.text,
        blockIndex: sentence.blockIndex,
        blockOffset: sentence.blockOffset + occurrence.start,
        passageOffset: sentence.blockOffset,
        anchorOffset: occurrence.start,
        fromTrackedKeyword: candidate.tracked,
      };
      // On ne propose que ce que le bouton « insérer » saura faire.
      if (insertLinkInHtml(ctx.html, suggestion) === null) continue;
      usedSentences.add(occurrence.sentence);
      usedAnchors.add(normalized);
      usedAnchors.add(`lemmes:${lemmas}`);
      out.push(suggestion);
      break;
    }
  }
  return out.sort((a, b) => b.score - a.score || a.blockIndex - b.blockIndex || a.blockOffset - b.blockOffset);
}

/* -------------------------------------------------------------------------- */
/* Liens entrants                                                              */
/* -------------------------------------------------------------------------- */

const REASONS: Record<IncomingReasonCode, string> = {
  title: "Titre proche du sujet de l'article.",
  keyword: "Traite du même sujet (mot-clé suivi de la page).",
};

function incomingBase(terms: PageTerms, ctx: DocContext): { base: number; code: IncomingReasonCode } | null {
  const keywordSet = ctx.keywordSet;
  const docWeights = new Map<string, number>();
  for (const lemma of ctx.titleLemmas) docWeights.set(lemma, 1);
  for (const lemma of keywordSet) docWeights.set(lemma, 2);
  if (docWeights.size === 0) return null;
  const required = keywordSet.size > 0 ? keywordSet : new Set(ctx.titleLemmas);
  let strongHit = false;
  for (const lemma of required) if (terms.strong.has(lemma)) strongHit = true;
  if (!strongHit) return null;

  let docTotal = 0;
  let docFound = 0;
  for (const [lemma, weight] of docWeights) {
    docTotal += weight;
    docFound += terms.strong.has(lemma) ? weight : terms.metaLemmas.has(lemma) ? weight * 0.5 : 0;
  }
  let pageTotal = 0;
  let pageFound = 0;
  for (const [lemma, weight] of terms.weights) {
    pageTotal += weight;
    if (docWeights.has(lemma)) pageFound += weight;
  }
  if (docTotal === 0 || pageTotal === 0) return null;
  const base = 100 * (0.65 * (docFound / docTotal) + 0.35 * (pageFound / pageTotal));

  const code: IncomingReasonCode = [...required].every((l) => terms.titleLemmas.has(l)) || ![...required].some((l) => terms.keywordLemmas.has(l)) ? "title" : "keyword";
  return { base, code };
}

/** Variantes d'ancre vers le nouvel article : mot-clé cible, titre du document, « en savoir plus sur … ». */
function anchorVariants(doc: LinkDocument, title: string): string[] {
  const keyword = (doc.keyword ?? "").trim();
  const variants: string[] = [];
  const push = (value: string) => {
    const v = value.trim();
    if (v !== "" && !variants.some((x) => normalizeAnchor(x) === normalizeAnchor(v))) variants.push(v);
  };
  push(keyword);
  if (title.length <= MAX_ANCHOR_VARIANT_TITLE) push(title);
  if (keyword !== "") push(`en savoir plus sur ${keyword}`);
  if (variants.length === 0) push(title);
  return variants;
}

/** Pages existantes qui devraient pointer vers l'article (voir l'en-tête du fichier pour les règles). */
export function suggestIncomingLinks(pages: readonly LinkIndexPage[], doc: LinkDocument, max = MAX_LINK_SUGGESTIONS): IncomingLinkSuggestion[] {
  return incomingFrom(pages, buildDocContext(doc), doc, max);
}

function incomingFrom(pages: readonly LinkIndexPage[], ctx: DocContext, doc: LinkDocument, max: number): IncomingLinkSuggestion[] {
  const variants = anchorVariants(doc, ctx.title);
  if (variants.length === 0) return [];
  const seen = new Set<string>();
  const found: { page: LinkIndexPage; score: number; code: IncomingReasonCode }[] = [];
  for (const page of pages) {
    if (pageExclusionReason(page) !== null) continue;
    const key = urlKey(page.url);
    if (key === null || seen.has(key) || isSelf(page, ctx)) continue;
    seen.add(key);
    const result = incomingBase(pageTerms(page), ctx);
    if (!result || result.base < MIN_RELEVANCE_SCORE) continue;
    found.push({ page, score: finalScore(result.base, page), code: result.code });
  }
  found.sort((a, b) => b.score - a.score || (a.page.url < b.page.url ? -1 : a.page.url > b.page.url ? 1 : 0));
  return found.slice(0, max).map((entry, rank) => ({
    url: entry.page.url,
    title: entry.page.title?.trim() || entry.page.h1?.trim() || entry.page.url,
    score: entry.score,
    anchor: variants[rank % variants.length]!,
    anchorAlternatives: variants.slice(),
    reason: REASONS[entry.code],
    reasonCode: entry.code,
    inlinks: entry.page.inlinks,
  }));
}

/* -------------------------------------------------------------------------- */
/* Plan complet                                                                */
/* -------------------------------------------------------------------------- */

/** Liens sortants, entrants et adresses connues pour un document, en un seul passage. */
export function planInternalLinks(pages: readonly LinkIndexPage[], doc: LinkDocument): InternalLinkPlan {
  const ctx = buildDocContext(doc);
  const alreadyLinkedUrls: string[] = [];
  for (const page of pages) {
    const key = urlKey(page.url);
    if (key !== null && ctx.linkedKeys.has(key) && pageExclusionReason(page) === null) alreadyLinkedUrls.push(page.url);
  }
  return {
    outgoing: outgoingFrom(pages, ctx, MAX_LINK_SUGGESTIONS),
    incoming: incomingFrom(pages, ctx, doc, MAX_LINK_SUGGESTIONS),
    knownUrls: knownInternalUrls(pages),
    alreadyLinkedUrls,
  };
}

/* -------------------------------------------------------------------------- */
/* Insertion dans le HTML                                                      */
/* -------------------------------------------------------------------------- */

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“",
  laquo: "«", raquo: "»", ndash: "–", mdash: "—", euro: "€", copy: "©", reg: "®", trade: "™", deg: "°", middot: "·", bull: "•",
  oelig: "œ", OElig: "Œ", aelig: "æ", AElig: "Æ", ccedil: "ç", Ccedil: "Ç", times: "×", frac12: "½", pound: "£",
  agrave: "à", aacute: "á", acirc: "â", auml: "ä", egrave: "è", eacute: "é", ecirc: "ê", euml: "ë", igrave: "ì", iacute: "í",
  icirc: "î", iuml: "ï", ograve: "ò", oacute: "ó", ocirc: "ô", ouml: "ö", ugrave: "ù", uacute: "ú", ucirc: "û", uuml: "ü",
  Agrave: "À", Aacute: "Á", Acirc: "Â", Auml: "Ä", Egrave: "È", Eacute: "É", Ecirc: "Ê", Euml: "Ë", Icirc: "Î", Iuml: "Ï",
  Ocirc: "Ô", Ouml: "Ö", Ugrave: "Ù", Ucirc: "Û", Uuml: "Ü",
};
const ENTITY = /&(#[xX][0-9a-fA-F]{1,6}|#[0-9]{1,7}|[A-Za-z][A-Za-z0-9]{1,10});/g;
const TAG_OR_COMMENT = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
/** Balises qui coupent le texte en blocs : une phrase ne traverse jamais l'une d'elles. */
const RUN_BREAKERS = new Set([
  "p", "h1", "h2", "h3", "h4", "h5", "h6", "li", "ul", "ol", "div", "blockquote", "td", "th", "tr", "table", "thead", "tbody",
  "tfoot", "section", "article", "aside", "header", "footer", "nav", "main", "figure", "figcaption", "dd", "dt", "dl", "pre",
  "br", "hr", "form", "fieldset", "details", "summary", "address", "caption",
]);
const SKIPPED = new Set(["script", "style", "noscript", "template", "svg", "head"]);

interface RunUnit {
  /** Numéro du segment de texte (entre deux balises) : une ancre ne peut pas en couvrir deux. */
  node: number;
  /** Début et fin (exclue) dans le HTML d'origine. */
  start: number;
  end: number;
  link: boolean;
}

interface Run {
  text: string;
  units: RunUnit[];
}

function isBlank(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f";
}

function decodeEntity(body: string): string | null {
  if (body.charCodeAt(0) === 35) {
    const hex = body[1] === "x" || body[1] === "X";
    const code = hex ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
    if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return null;
    return String.fromCodePoint(code);
  }
  return NAMED_ENTITIES[body] ?? null;
}

/** Découpe le HTML en « runs » de texte décodé (un par bloc), chaque caractère relié à sa position dans le HTML. */
function scanRuns(html: string): Run[] {
  const runs: Run[] = [];
  let current: Run = { text: "", units: [] };
  let linkDepth = 0;
  let node = 0;

  const flush = () => {
    if (current.text.trim() !== "") runs.push(current);
    current = { text: "", units: [] };
  };

  const addText = (from: number, to: number) => {
    if (to <= from) return;
    node++;
    const raw = html.slice(from, to);
    let i = 0;
    const push = (ch: string, start: number, end: number) => {
      if (isBlank(ch)) {
        if (current.text === "" || current.text.endsWith(" ")) return;
        ch = " ";
      }
      for (let k = 0; k < ch.length; k++) {
        current.text += ch[k];
        current.units.push({ node, start: from + start, end: from + end, link: linkDepth > 0 });
      }
    };
    while (i < raw.length) {
      if (raw[i] === "&") {
        ENTITY.lastIndex = i;
        const match = ENTITY.exec(raw);
        if (match && match.index === i) {
          const decoded = decodeEntity(match[1]!);
          if (decoded !== null) {
            push(decoded, i, i + match[0].length);
            i += match[0].length;
            continue;
          }
        }
      }
      push(raw[i]!, i, i + 1);
      i++;
    }
  };

  let last = 0;
  TAG_OR_COMMENT.lastIndex = 0;
  let match = TAG_OR_COMMENT.exec(html);
  while (match !== null) {
    addText(last, match.index);
    last = match.index + match[0].length;
    const name = (match[2] ?? "").toLowerCase();
    if (name !== "") {
      const closing = match[1] === "/";
      if (!closing && SKIPPED.has(name) && !match[0].endsWith("/>")) {
        const close = new RegExp(`</${name}\\s*>`, "i").exec(html.slice(last));
        last = close ? last + close.index + close[0].length : html.length;
        TAG_OR_COMMENT.lastIndex = last;
      }
      if (name === "a") {
        if (closing) linkDepth = Math.max(0, linkDepth - 1);
        else if (!match[0].endsWith("/>")) linkDepth++;
        node++; // une balise sépare toujours deux segments
      } else if (RUN_BREAKERS.has(name)) flush();
      else node++;
    }
    match = TAG_OR_COMMENT.exec(html);
  }
  addText(last, html.length);
  flush();
  return runs;
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Ce qu'il faut pour localiser une insertion (sous-ensemble de `OutgoingLinkSuggestion`). */
export type LinkInsertion = Pick<OutgoingLinkSuggestion, "url" | "anchor" | "passage"> & Partial<Pick<OutgoingLinkSuggestion, "blockIndex" | "anchorOffset">>;

/**
 * Insère `<a href="url">ancre</a>` dans le HTML, à la première occurrence de l'ancre dans le passage (la phrase est
 * retrouvée par recherche de son texte, espaces compressés, entités décodées), jamais dans un lien existant.
 * Renvoie null si le passage ou l'ancre est introuvable, si l'ancre n'est que dans un lien, ou si elle chevauche une
 * balise (par exemple « assurance » en gras suivi de « auto » en texte simple). Les entités et les balises voisines
 * (`<strong>`…) sont conservées telles quelles. Ne modifie aucun autre octet du HTML.
 */
export function insertLinkInHtml(html: string, suggestion: LinkInsertion): string | null {
  const anchor = suggestion.anchor;
  const passage = suggestion.passage.replace(/[ \t\r\n\f]+/g, " ").trim();
  if (anchor === "" || passage === "" || !passage.includes(anchor) || suggestion.url.trim() === "") return null;

  const runs = scanRuns(html);
  const matches: { run: Run; at: number; ordinal: number }[] = [];
  runs.forEach((run, ordinal) => {
    let at = run.text.indexOf(passage);
    while (at >= 0) {
      matches.push({ run, at, ordinal });
      at = run.text.indexOf(passage, at + 1);
    }
  });
  if (matches.length === 0) return null;
  const preferred = suggestion.blockIndex !== undefined ? matches.find((m) => m.ordinal === suggestion.blockIndex) : undefined;
  const ordered = preferred ? [preferred, ...matches.filter((m) => m !== preferred)] : matches;

  const offsets: number[] = [];
  if (suggestion.anchorOffset !== undefined && passage.startsWith(anchor, suggestion.anchorOffset)) offsets.push(suggestion.anchorOffset);
  for (let at = passage.indexOf(anchor); at >= 0; at = passage.indexOf(anchor, at + 1)) if (!offsets.includes(at)) offsets.push(at);

  for (const { run, at } of ordered) {
    for (const offset of offsets) {
      const from = at + offset;
      const to = from + anchor.length;
      const units = run.units.slice(from, to);
      if (units.length !== anchor.length) continue;
      const first = units[0]!;
      const lastUnit = units[units.length - 1]!;
      if (units.some((u) => u.link || u.node !== first.node)) continue;
      return `${html.slice(0, first.start)}<a href="${escapeAttribute(suggestion.url)}">${html.slice(first.start, lastUnit.end)}</a>${html.slice(lastUnit.end)}`;
    }
  }
  return null;
}
