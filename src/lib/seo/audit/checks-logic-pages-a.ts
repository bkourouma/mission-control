/**
 * Contrôles de page, première série (lot 2) : exploration, robots (page), HTTPS (page), performance hors PageSpeed.
 * Fonctions pures : `null` = aucun problème, sinon un détail court. Les seuils viennent du catalogue (3e argument),
 * avec une valeur de repli égale à celle du catalogue.
 */
import { isErrorPage, isFailedFetch, isHtmlPage, isHttpUrl, isHttpsUrl, isIndexableHtmlPage, isNoindex, urlParamCount, urlPath } from "./checks-logic-helpers";
import type { CheckParams, PageCheckFn, PageCheckRegistry, PageRow } from "./checks-logic-types";

/* ---------- Utilitaires locaux ---------- */

const param = (params: CheckParams, key: string, fallback: number): number => {
  const v = params[key];
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
};

const cut = (s: string, max = 200): string => (s.length > max ? s.slice(0, max) : s);

/** Adresses traversées dans l'ordre : url, étapes de la chaîne, adresse finale (sans doubler la première étape, qui porte `url`). Vide sans redirection. */
function visitedUrls(page: PageRow): string[] {
  if (page.redirectChain.length === 0) return [];
  const list = page.redirectChain.map((h) => h.url);
  if (list[0] !== page.url) list.unshift(page.url);
  if (page.finalUrl) list.push(page.finalUrl);
  return list;
}

/* ---------- Exploration ---------- */

const pageHttp4xx: PageCheckFn = (p) => (p.statusCode != null && p.statusCode >= 400 && p.statusCode < 500 ? { observed: p.statusCode } : null);

const pageHttp5xx: PageCheckFn = (p) => (p.statusCode != null && p.statusCode >= 500 && p.statusCode < 600 ? { observed: p.statusCode } : null);

// Convention du robot : échec de récupération (fetchError renseigné) ; une page bloquée par robots.txt n'est pas « sans réponse ».
// Une page que rien ne référence (ni lien, ni sitemap) n'est pas signalée (prudence).
const pageNoResponse: PageCheckFn = (p) => {
  if (!isFailedFetch(p)) return null;
  return p.inlinks > 0 || p.inSitemap ? { error: cut(p.fetchError ?? "") } : null;
};

// `statusCode` = code de la première réponse (la page redirigée a sa propre ligne).
const pageRedirectPermanent: PageCheckFn = (p) => (p.statusCode === 301 || p.statusCode === 308 ? { observed: p.statusCode } : null);

const pageRedirectTemporary: PageCheckFn = (p) => (p.statusCode === 302 || p.statusCode === 303 || p.statusCode === 307 ? { observed: p.statusCode } : null);

const redirectChain: PageCheckFn = (p, _e, params) => {
  const limit = param(params, "maxHops", 1);
  return p.redirectChain.length > limit ? { observed: p.redirectChain.length, limit } : null;
};

const redirectLoop: PageCheckFn = (p) => {
  const seen = new Set<string>();
  for (const u of visitedUrls(p)) {
    if (seen.has(u)) return { url: cut(u) };
    seen.add(u);
  }
  return null;
};

// Statut final lu sur la ligne de la cible (env.targets, clé = finalUrl) ; cible inconnue = pas de problème (prudence).
// Une page en échec de récupération avec chaîne (boucle, trop de sauts) n'est pas signalée ici : pas de finalUrl exploitable.
const redirectToError: PageCheckFn = (p, e) => {
  if (p.redirectChain.length === 0 || !p.finalUrl) return null;
  const target = e.targets.get(p.finalUrl);
  if (!target || !isErrorPage(target)) return null;
  return { target: cut(p.finalUrl), observed: target.statusCode, ...(target.fetchError ? { error: cut(target.fetchError) } : {}) };
};

const pageTooDeep: PageCheckFn = (p, _e, params) => {
  const limit = param(params, "maxDepth", 3);
  return p.depth != null && p.depth > limit ? { observed: p.depth, limit } : null;
};

// Une page bloquée par robots.txt n'est pas une erreur (isErrorPage).
const sitemapUrlError: PageCheckFn = (p) => (p.inSitemap && isErrorPage(p) ? { observed: p.statusCode } : null);

const sitemapUrlRedirected: PageCheckFn = (p) =>
  p.inSitemap && ((p.statusCode != null && p.statusCode >= 300 && p.statusCode < 400) || p.redirectChain.length > 0) ? { observed: p.statusCode } : null;

const sitemapUrlNoindex: PageCheckFn = (p) => (p.inSitemap && isNoindex(p) ? {} : null);

const sitemapUrlBlocked: PageCheckFn = (p) => (p.inSitemap && p.blockedByRobots ? {} : null);

// Hypothèse : sans sitemap lu sur le site, le contrôle ne s'applique pas (sinon toutes les pages seraient signalées).
const pageNotInSitemap: PageCheckFn = (p, e) => (e.site.hasSitemap && isIndexableHtmlPage(p) && !p.inSitemap ? {} : null);

/**
 * Page « chronométrée » : page HTML lue (2xx, HTML, sans erreur de récupération) ET sans redirection (redirectChain vide).
 * Les contrôles d'adresse (longueur, majuscules, « _ », paramètres) et de temps de réponse ne jugent que ces pages :
 * une redirection, une erreur ou une page bloquée n'est pas jugée ici. Définition unique.
 */
export const isTimedHtmlPage = (p: PageRow): boolean => isHtmlPage(p) && p.redirectChain.length === 0;

const urlTooManyParams: PageCheckFn = (p, _e, params) => {
  if (!isTimedHtmlPage(p)) return null;
  const limit = param(params, "maxParams", 2);
  const observed = urlParamCount(p.url);
  return observed > limit ? { observed, limit } : null;
};

const urlTooLong: PageCheckFn = (p, _e, params) => {
  if (!isTimedHtmlPage(p)) return null;
  const limit = param(params, "maxLength", 115);
  return p.url.length > limit ? { observed: p.url.length, limit } : null;
};

// Majuscules et « _ » : dans le CHEMIN seulement (le domaine et la requête sont exclus).
const urlUppercase: PageCheckFn = (p) => (isTimedHtmlPage(p) && /[A-Z]/.test(urlPath(p.url)) ? { path: cut(urlPath(p.url)) } : null);

const urlUnderscore: PageCheckFn = (p) => (isTimedHtmlPage(p) && urlPath(p.url).includes("_") ? { path: cut(urlPath(p.url)) } : null);

/* ---------- Robots (page) ---------- */

// `indexable` est ignoré : une page bloquée n'est pas lue, donc jamais « indexable » au sens du robot.
const robotsBlocksImportantPage: PageCheckFn = (p, _e, params) => {
  const minInlinks = param(params, "minInlinks", 3);
  if (!p.blockedByRobots) return null;
  if (p.inSitemap || p.inlinks >= minInlinks) return { inSitemap: p.inSitemap, inlinks: p.inlinks, limit: minInlinks };
  return null;
};

const pageBlockedByRobots: PageCheckFn = (p) => (p.blockedByRobots ? {} : null);

/* ---------- HTTPS (page) ---------- */

// Hypothèse : tous exigent un site en https, sauf mixed-content qui exige seulement une page en https.
// Seulement pour les pages répondant en 2xx : une redirection, une erreur ou une page bloquée n'est pas jugée ici.
const pageServedOverHttp: PageCheckFn = (p, e) => {
  if (!e.site.isHttps) return null;
  if (p.statusCode == null || p.statusCode < 200 || p.statusCode >= 300) return null;
  const back = isHttpUrl(p.url) ? p.url : (visitedUrls(p).find(isHttpUrl) ?? (isHttpUrl(p.finalUrl) ? p.finalUrl : null));
  return back ? { url: cut(back) } : null;
};

const mixedContent: PageCheckFn = (p) => {
  const address = p.finalUrl ?? p.url;
  return isHttpsUrl(address) && p.mixedContentCount > 0 ? { observed: p.mixedContentCount } : null;
};

const internalLinkHttp: PageCheckFn = (_p, e) => (e.site.isHttps && e.links.internalToHttp > 0 ? { observed: e.links.internalToHttp } : null);

const canonicalHttp: PageCheckFn = (p, e) => (e.site.isHttps && isHttpUrl(p.canonical) ? { canonical: cut(p.canonical ?? "") } : null);

const hreflangHttp: PageCheckFn = (p, e) => {
  if (!e.site.isHttps) return null;
  const bad = p.hreflang.filter((h) => isHttpUrl(h.url));
  return bad.length > 0 ? { observed: bad.length, example: cut(bad[0].url) } : null;
};

const sitemapUrlHttp: PageCheckFn = (p, e) => (e.site.isHttps && p.inSitemap && isHttpUrl(p.url) ? {} : null);

/* ---------- Performance (hors PageSpeed) ---------- */

/** Temps de réponse mesuré (responseMs non nul) d'une page chronométrée (isTimedHtmlPage), sinon null. */
const responseMs = (p: PageRow): number | null => (p.responseMs != null && isTimedHtmlPage(p) ? p.responseMs : null);

const FAST_MAX_MS = 500;
const CORRECT_MAX_MS = 1000;
const SLOW_MAX_MS = 3000;

/**
 * Tranches du temps de réponse, en millisecondes ENTIÈRES : min inclus, max exclu (null = sans borne).
 * « Lent » va de 1000 à 3000 INCLUS, d'où max 3001 ; « très lent » commence donc à 3001. Le moteur s'en sert pour
 * calculer les mêmes tranches en SQL ; elles correspondent aux seuils par défaut du catalogue.
 * Les tranches ne concernent que les pages chronométrées (isTimedHtmlPage : HTML lu en 2xx, sans redirection).
 */
export const RESPONSE_TIME_BANDS: ReadonlyArray<{ id: string; label: string; min: number; max: number | null }> = [
  { id: "response-fast", label: "Rapide (moins de 0,5 s)", min: 0, max: FAST_MAX_MS },
  { id: "response-correct", label: "Correct (0,5 à 1 s)", min: FAST_MAX_MS, max: CORRECT_MAX_MS },
  { id: "response-slow", label: "Lent (1 à 3 s)", min: CORRECT_MAX_MS, max: SLOW_MAX_MS + 1 },
  { id: "response-very-slow", label: "Très lent (plus de 3 s)", min: SLOW_MAX_MS + 1, max: null },
];

const responseFast: PageCheckFn = (p, _e, params) => {
  const ms = responseMs(p);
  const limit = param(params, "maxMs", FAST_MAX_MS);
  return ms != null && ms < limit ? { observed: ms, limit } : null;
};

const responseCorrect: PageCheckFn = (p, _e, params) => {
  const ms = responseMs(p);
  const limit = param(params, "maxMs", CORRECT_MAX_MS);
  return ms != null && ms >= FAST_MAX_MS && ms < limit ? { observed: ms, limit } : null;
};

// Borne basse = 1000 (maxMs du catalogue pour « correct »), borne haute 3000 incluse.
const responseSlow: PageCheckFn = (p, _e, params) => {
  const ms = responseMs(p);
  const limit = param(params, "maxMs", SLOW_MAX_MS);
  return ms != null && ms >= CORRECT_MAX_MS && ms <= limit ? { observed: ms, limit } : null;
};

const responseVerySlow: PageCheckFn = (p, _e, params) => {
  const ms = responseMs(p);
  const limit = param(params, "maxMs", SLOW_MAX_MS);
  return ms != null && ms > limit ? { observed: ms, limit } : null;
};

/** Poids : strict, valeur nulle = pas de problème, pages HTML lues seulement. */
const heavy =
  (field: "htmlBytes" | "cssBytes" | "jsBytes" | "imageBytes", fallback: number): PageCheckFn =>
  (p, _e, params) => {
    const limit = param(params, "maxBytes", fallback);
    const observed = p[field];
    return isHtmlPage(p) && observed != null && observed > limit ? { observed, limit } : null;
  };

const pageTotalTooHeavy: PageCheckFn = (p, _e, params) => {
  if (!isHtmlPage(p)) return null;
  const limit = param(params, "maxBytes", 5_000_000);
  const observed = [p.htmlBytes, p.cssBytes, p.jsBytes, p.imageBytes].reduce<number>((s, v) => s + (v ?? 0), 0);
  return observed > limit ? { observed, limit } : null;
};

const pageTooManyImages: PageCheckFn = (p, _e, params) => {
  const limit = param(params, "maxCount", 60);
  return isHtmlPage(p) && p.imagesCount > limit ? { observed: p.imagesCount, limit } : null;
};

export const PAGE_CHECKS_A: PageCheckRegistry = {
  "page-http-4xx": pageHttp4xx,
  "page-http-5xx": pageHttp5xx,
  "page-no-response": pageNoResponse,
  "page-redirect-permanent": pageRedirectPermanent,
  "page-redirect-temporary": pageRedirectTemporary,
  "redirect-chain": redirectChain,
  "redirect-loop": redirectLoop,
  "redirect-to-error": redirectToError,
  "page-too-deep": pageTooDeep,
  "sitemap-url-error": sitemapUrlError,
  "sitemap-url-redirected": sitemapUrlRedirected,
  "sitemap-url-noindex": sitemapUrlNoindex,
  "sitemap-url-blocked": sitemapUrlBlocked,
  "page-not-in-sitemap": pageNotInSitemap,
  "url-too-many-params": urlTooManyParams,
  "url-too-long": urlTooLong,
  "url-uppercase": urlUppercase,
  "url-underscore": urlUnderscore,
  "robots-blocks-important-page": robotsBlocksImportantPage,
  "page-blocked-by-robots": pageBlockedByRobots,
  "page-served-over-http": pageServedOverHttp,
  "mixed-content": mixedContent,
  "internal-link-http": internalLinkHttp,
  "canonical-http": canonicalHttp,
  "hreflang-http": hreflangHttp,
  "sitemap-url-http": sitemapUrlHttp,
  "response-fast": responseFast,
  "response-correct": responseCorrect,
  "response-slow": responseSlow,
  "response-very-slow": responseVerySlow,
  "html-too-heavy": heavy("htmlBytes", 2_097_152),
  "css-too-heavy": heavy("cssBytes", 300_000),
  "js-too-heavy": heavy("jsBytes", 1_000_000),
  "images-too-heavy": heavy("imageBytes", 3_000_000),
  "page-total-too-heavy": pageTotalTooHeavy,
  "page-too-many-images": pageTooManyImages,
};
