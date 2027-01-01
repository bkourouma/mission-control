/**
 * Contrôles de page, famille B : international (hreflang, lang), maillage interne et balisage structuré.
 * Fonctions pures : elles ne lisent que la page, l'environnement préparé par le chargeur et les seuils du catalogue.
 */
import { isErrorPage, isHtmlPage, isIndexableHtmlPage, isNoindex, isRedirectStatus } from "./checks-logic-helpers";
import type { CheckDetail, CheckParams, PageCheckEnv, PageCheckRegistry, PageRow, TargetPage } from "./checks-logic-types";

const MAX_LIST = 10;
const MAX_TEXT = 200;

/** Codes de langue ISO 639-1 (liste complète). */
const ISO_639_1 = new Set(
  (
    "aa ab ae af ak am an ar as av ay az ba be bg bh bi bm bn bo br bs ca ce ch co cr cs cu cv cy da de dv dz ee el en eo es et eu " +
    "fa ff fi fj fo fr fy ga gd gl gn gu gv ha he hi ho hr ht hu hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn " +
    "ko kr ks ku kv kw ky la lb lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny oc oj om or os " +
    "pa pi pl ps pt qu rm rn ro ru rw sa sc sd se sg si sk sl sm sn so sq sr ss st su sv sw ta te tg th ti tk tl tn to tr ts tt tw " +
    "ty ug uk ur uz ve vi vo wa wo xh yi yo za zh zu"
  ).split(" "),
);

const truncate = (s: string): string => (s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) : s);

/** Adresse normalisée pour comparaison : sans fragment, sans « / » final, schéma et domaine en minuscules. */
function normUrl(url: string): string {
  const raw = url.trim();
  try {
    const u = new URL(raw);
    u.hash = "";
    let path = u.pathname;
    if (path.length > 1) path = path.replace(/\/+$/, "");
    if (path === "/") path = "";
    return `${u.protocol}//${u.host}${path}${u.search}`;
  } catch {
    return raw.replace(/#.*$/, "").replace(/\/+$/, "");
  }
}

/** Adresses propres de la page (demandée et finale), normalisées. */
function ownUrls(page: PageRow): Set<string> {
  const set = new Set<string>([normUrl(page.url)]);
  if (page.finalUrl) set.add(normUrl(page.finalUrl));
  return set;
}

const hasHreflang = (page: PageRow): boolean => isHtmlPage(page) && page.hreflang.length > 0;

/** Code hreflang valide : « x-default », ou langue ISO 639-1 [+ script 4 lettres] [+ région 2 lettres ou UN M.49 à 3 chiffres, ex. es-419]. */
export function isValidHreflangCode(code: string): boolean {
  const c = code.trim().toLowerCase();
  if (c === "x-default") return true;
  const m = /^([a-z]{2})(?:-([a-z]{4}))?(?:-([a-z]{2}|[0-9]{3}))?$/.exec(c);
  return !!m && ISO_639_1.has(m[1]);
}

/**
 * Hypothèse : une cible absente de env.targets est inconnue, donc jamais signalée.
 * Parcourt les entrées hreflang dont la cible est connue et applique `bad`.
 */
function badTargets(page: PageRow, env: PageCheckEnv, bad: (t: TargetPage) => boolean): CheckDetail | null {
  if (!hasHreflang(page)) return null;
  const urls: string[] = [];
  for (const e of page.hreflang) {
    const t = env.targets.get(e.url);
    if (t && bad(t)) urls.push(truncate(e.url));
  }
  return urls.length > 0 ? { count: urls.length, urls: urls.slice(0, MAX_LIST) } : null;
}

const hreflangInvalidCode = (page: PageRow): CheckDetail | null => {
  if (!hasHreflang(page)) return null;
  const invalid = page.hreflang.filter((e) => !isValidHreflangCode(e.lang)).map((e) => truncate(e.lang));
  return invalid.length > 0 ? { count: invalid.length, codes: invalid.slice(0, MAX_LIST) } : null;
};

/**
 * Hypothèse : le retour est cherché par adresse normalisée ; la cible égale à la page elle-même est ignorée.
 * Une cible qui n'est pas une page HTML lue en 2xx (erreur, redirection, non HTML, bloquée, non lue) est inconnue : pas de problème.
 */
const hreflangNoReturn = (page: PageRow, env: PageCheckEnv): CheckDetail | null => {
  if (!hasHreflang(page)) return null;
  const own = ownUrls(page);
  const missing: string[] = [];
  for (const e of page.hreflang) {
    const t = env.targets.get(e.url);
    if (!t || !isHtmlPage(t) || own.has(normUrl(e.url))) continue;
    if (!t.hreflang.some((b) => own.has(normUrl(b.url)))) missing.push(truncate(e.url));
  }
  return missing.length > 0 ? { count: missing.length, urls: missing.slice(0, MAX_LIST) } : null;
};

const hreflangNoSelfReference = (page: PageRow): CheckDetail | null => {
  if (!hasHreflang(page)) return null;
  const own = ownUrls(page);
  if (page.canonical) own.add(normUrl(page.canonical));
  return page.hreflang.some((e) => own.has(normUrl(e.url))) ? null : { entries: page.hreflang.length };
};

const hreflangDuplicateLanguage = (page: PageRow): CheckDetail | null => {
  if (!hasHreflang(page)) return null;
  const byCode = new Map<string, Set<string>>();
  for (const e of page.hreflang) {
    const code = e.lang.trim().toLowerCase();
    if (!byCode.has(code)) byCode.set(code, new Set());
    byCode.get(code)!.add(e.url);
  }
  const dup = [...byCode.entries()].filter(([, urls]) => urls.size >= 2).map(([code]) => code);
  return dup.length > 0 ? { codes: dup.slice(0, MAX_LIST) } : null;
};

const hreflangNoXDefault = (page: PageRow): CheckDetail | null =>
  hasHreflang(page) && !page.hreflang.some((e) => e.lang.trim().toLowerCase() === "x-default") ? {} : null;

const LANG_RE = /^[a-z]{2,3}(?:-[a-z]{4})?(?:-(?:[a-z]{2}|\d{3}))?$/i;

const langMissing = (page: PageRow): CheckDetail | null => (isHtmlPage(page) && !(page.lang ?? "").trim() ? {} : null);

const langInvalid = (page: PageRow): CheckDetail | null => {
  if (!isHtmlPage(page)) return null;
  const lang = (page.lang ?? "").trim();
  if (!lang) return null;
  return LANG_RE.test(lang) ? null : { lang: truncate(lang) };
};

/** Compte positif d'un fait de liens, pour une page HTML lue. */
function linkCount(key: keyof PageCheckEnv["links"]) {
  return (page: PageRow, env: PageCheckEnv): CheckDetail | null => {
    const n = env.links[key];
    return isHtmlPage(page) && n > 0 ? { count: n } : null;
  };
}

/**
 * Page orpheline : page HTML présente dans le sitemap que l'exploration n'a JAMAIS atteinte par un lien (profondeur nulle).
 * Ce n'est pas `inlinks === 0` : la cible d'une redirection ou un lien au-delà du plafond de liens a une profondeur. L'accueil (depth 0)
 * et toute profondeur non nulle ne sont jamais orphelins ; une page hors sitemap n'est pas signalée (on ne sait pas si elle est voulue).
 * Muet si la source « site » (suivre les liens) était désactivée : aucune page n'est alors atteinte par un lien, tout serait faux positif.
 * Une seule définition de l'orpheline pour tout le projet (moteur de contrôles et statistiques du robot).
 */
const pageOrphan = (page: PageRow, env: PageCheckEnv): CheckDetail | null =>
  env.site.followLinks && isHtmlPage(page) && page.inSitemap && page.depth == null ? {} : null;

/** Muet si le robot a plafonné les liens (1 000 liens internes par page) : les liens entrants sont alors sous-estimés. */
const pageOneInlink = (page: PageRow, env: PageCheckEnv): CheckDetail | null =>
  !env.site.linksTruncated && isIndexableHtmlPage(page) && page.inlinks === 1 && page.depth !== 0 ? { inlinks: 1 } : null;

const pageTooManyOutlinks = (page: PageRow, _env: PageCheckEnv, params: CheckParams): CheckDetail | null => {
  const max = params.maxLinks ?? 200;
  return isHtmlPage(page) && page.internalLinksOut > max ? { count: page.internalLinksOut, max } : null;
};

const pageNoOutlinks = (page: PageRow): CheckDetail | null => (isHtmlPage(page) && page.internalLinksOut === 0 ? {} : null);
const pageOneOutlink = (page: PageRow): CheckDetail | null => (isHtmlPage(page) && page.internalLinksOut === 1 ? {} : null);

/** Muet si les liens sont plafonnés (rang sous-estimé). */
const linkrankVeryLow = (page: PageRow, env: PageCheckEnv, params: CheckParams): CheckDetail | null => {
  if (env.site.linksTruncated) return null;
  const max = params.maxRank ?? 10;
  return isIndexableHtmlPage(page) && page.linkRank != null && page.linkRank < max ? { linkRank: page.linkRank, max } : null;
};

const homeNoStructuredData = (page: PageRow): CheckDetail | null =>
  isHtmlPage(page) && page.depth === 0 && page.schemaTypes.length === 0 ? {} : null;

const schemaTypesDetected = (page: PageRow): CheckDetail | null =>
  page.schemaTypes.length > 0 ? { types: page.schemaTypes.slice(0, 20).map(truncate) } : null;

const schemaJsonldInvalid = (page: PageRow): CheckDetail | null =>
  page.schemaInvalidCount > 0 ? { count: page.schemaInvalidCount } : null;

/** Ancres génériques (minuscules, sans accents ni ponctuation finale) ; le moteur s'en sert aussi pour compter en SQL. */
export const GENERIC_ANCHORS: readonly string[] = [
  "cliquez ici",
  "cliquer ici",
  "en savoir plus",
  "lire la suite",
  "lire plus",
  "voir plus",
  "voir la suite",
  "voir tout",
  "decouvrir",
  "ici",
  "suite",
  "lien",
  "plus",
  "click here",
  "read more",
  "learn more",
  "see more",
  "more",
  "here",
  "link",
];

/** Minuscules, sans accents, espaces réduits, ponctuation et symboles de bord retirés. */
export function normalizeAnchor(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "")
    .trim();
}

const GENERIC_SET = new Set(GENERIC_ANCHORS);
export const isGenericAnchor = (text: string | null | undefined): boolean => !!text && GENERIC_SET.has(normalizeAnchor(text));

export const PAGE_CHECKS_B: PageCheckRegistry = {
  "hreflang-invalid-code": hreflangInvalidCode,
  "hreflang-no-return": hreflangNoReturn,
  "hreflang-no-self-reference": hreflangNoSelfReference,
  "hreflang-target-error": (page, env) => badTargets(page, env, (t) => isErrorPage(t)),
  "hreflang-target-redirected": (page, env) =>
    badTargets(page, env, (t) => t.redirectChain.length > 0 || isRedirectStatus(t.statusCode)),
  "hreflang-target-noindex": (page, env) => badTargets(page, env, (t) => isNoindex(t)),
  "hreflang-target-canonical-other": (page, env) =>
    badTargets(page, env, (t) => !!t.canonical && normUrl(t.canonical) !== normUrl(t.url)),
  "hreflang-duplicate-language": hreflangDuplicateLanguage,
  "hreflang-no-x-default": hreflangNoXDefault,
  "lang-missing": langMissing,
  "lang-invalid": langInvalid,
  "page-orphan": pageOrphan,
  "internal-link-broken": linkCount("internalBroken"),
  "internal-link-to-redirect": linkCount("internalToRedirect"),
  "internal-link-to-noindex": linkCount("internalToNoindex"),
  "page-one-inlink": pageOneInlink,
  "page-too-many-outlinks": pageTooManyOutlinks,
  "page-no-outlinks": pageNoOutlinks,
  "page-one-outlink": pageOneOutlink,
  "anchor-empty": linkCount("anchorEmpty"),
  "anchor-generic": linkCount("anchorGeneric"),
  "linkrank-very-low": linkrankVeryLow,
  "internal-link-nofollow": linkCount("internalNofollow"),
  "external-link-broken": linkCount("externalBroken"),
  "home-no-structured-data": homeNoStructuredData,
  "schema-types-detected": schemaTypesDetected,
  "schema-jsonld-invalid": schemaJsonldInvalid,
};
