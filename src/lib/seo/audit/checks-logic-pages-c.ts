/**
 * Contrôles de page, famille C (lot 2) : balises (titre, description, h1, canonical, robots), contenu, images et PageSpeed.
 * Fonctions PURES : (page, env, params) -> null (aucun problème) ou détail court.
 * Les contrôles de contenu exigent une page HTML lue (isHtmlPage) : une page 404 ou une redirection n'a rien à contrôler.
 */
import { isErrorPage, isHtmlPage, isIndexableHtmlPage, isNofollow, isNoindex, isRedirectStatus } from "./checks-logic-helpers";
import type { CheckDetail, CheckParams, PageCheckEnv, PageCheckFn, PageCheckRegistry, PageRow, TargetPage } from "./checks-logic-types";

const MAX_TEXT = 200;
const cut = (s: string): string => (s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) : s);
const blank = (s: string | null | undefined): boolean => s == null || s.trim() === "";
const num = (params: CheckParams, key: string, fallback: number): number => {
  const v = params[key];
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
};

function normalizeUrl(raw: string): string {
  const s = raw.trim();
  try {
    const u = new URL(s);
    u.hash = "";
    const path = u.pathname.replace(/\/+$/, "");
    return `${u.protocol.toLowerCase()}//${u.host.toLowerCase()}${path}${u.search}`;
  } catch {
    return s.replace(/#.*$/, "").replace(/\/+$/, "");
  }
}

/**
 * Comparaison tolérante de deux adresses : sans fragment, sans « / » final, schéma et domaine en minuscules.
 * Adresse illisible : comparaison de chaînes après retrait du fragment et du « / » final.
 */
export function sameUrl(a: string, b: string): boolean {
  return normalizeUrl(a) === normalizeUrl(b);
}

function titleLen(p: PageRow): number {
  return p.titleLength ?? (p.title ?? "").trim().length;
}
function descLen(p: PageRow): number {
  return p.metaDescriptionLength ?? (p.metaDescription ?? "").trim().length;
}

/** Canonical présente et différente de la page (adresse demandée ET adresse finale) ; sinon null. */
function canonicalElsewhere(p: PageRow): string | null {
  if (blank(p.canonical)) return null;
  const c = p.canonical as string;
  if (sameUrl(c, p.url)) return null;
  if (p.finalUrl && sameUrl(c, p.finalUrl)) return null;
  return c;
}

/** Vrai si la canonical de la page pointe ailleurs que vers elle-même (même tolérance que canonical-other). Utilisé aussi par les chargeurs SQL (doublons). */
export function isCanonicalElsewhere(p: Pick<PageRow, "url" | "finalUrl" | "canonical">): boolean {
  return canonicalElsewhere(p as PageRow) !== null;
}

// Index normalisé -> cible, construit une seule fois par Map `env.targets` (clé = forme sameUrl-compatible).
// En cas de formes identiques, la première cible dans l'ordre d'itération l'emporte (comportement de l'ancien parcours).
const targetIndexes = new WeakMap<ReadonlyMap<string, TargetPage>, Map<string, TargetPage>>();

function targetIndex(targets: ReadonlyMap<string, TargetPage>): Map<string, TargetPage> {
  let index = targetIndexes.get(targets);
  if (!index) {
    index = new Map();
    for (const [key, t] of targets) {
      const n = normalizeUrl(key);
      if (!index.has(n)) index.set(n, t);
    }
    targetIndexes.set(targets, index);
  }
  return index;
}

/** Cible de canonical connue dans env.targets (clé exacte, sinon correspondance tolérante en O(1)) ; undefined = inconnue = pas de problème. */
export function canonicalTarget(canonical: string, env: PageCheckEnv): TargetPage | undefined {
  const exact = env.targets.get(canonical);
  if (exact) return exact;
  return targetIndex(env.targets).get(normalizeUrl(canonical));
}

const titleMissing: PageCheckFn = (p) => (isHtmlPage(p) && blank(p.title) ? {} : null);

const titleTooShort: PageCheckFn = (p, _e, params) => {
  if (!isHtmlPage(p) || blank(p.title)) return null;
  const min = num(params, "minLength", 30);
  const len = titleLen(p);
  return len < min ? { length: len, minLength: min } : null;
};
const titleTooLong: PageCheckFn = (p, _e, params) => {
  if (!isHtmlPage(p) || blank(p.title)) return null;
  const max = num(params, "maxLength", 60);
  const len = titleLen(p);
  return len > max ? { length: len, maxLength: max } : null;
};

const descriptionMissing: PageCheckFn = (p) => (isHtmlPage(p) && blank(p.metaDescription) ? {} : null);
const descriptionTooShort: PageCheckFn = (p, _e, params) => {
  if (!isHtmlPage(p) || blank(p.metaDescription)) return null;
  const min = num(params, "minLength", 70);
  const len = descLen(p);
  return len < min ? { length: len, minLength: min } : null;
};
const descriptionTooLong: PageCheckFn = (p, _e, params) => {
  if (!isHtmlPage(p) || blank(p.metaDescription)) return null;
  const max = num(params, "maxLength", 160);
  const len = descLen(p);
  return len > max ? { length: len, maxLength: max } : null;
};

const h1Missing: PageCheckFn = (p) => (isHtmlPage(p) && p.h1Count === 0 ? {} : null);
const h1Multiple: PageCheckFn = (p) => (isHtmlPage(p) && p.h1Count > 1 ? { count: p.h1Count } : null);
const h1TooLong: PageCheckFn = (p, _e, params) => {
  if (!isHtmlPage(p) || blank(p.h1)) return null;
  const max = num(params, "maxLength", 70);
  const len = (p.h1 as string).trim().length;
  return len > max ? { length: len, maxLength: max } : null;
};

/** Doublon : page indexable, valeur non vide et partagée par plus d'une page indexable (compteur du chargeur). */
const duplicate =
  (value: (p: PageRow) => string | null, count: (e: PageCheckEnv) => number): PageCheckFn =>
  (p, env) => {
    if (!isIndexableHtmlPage(p) || blank(value(p))) return null;
    const n = count(env);
    return n > 1 ? { count: n } : null;
  };

const canonicalMissing: PageCheckFn = (p) => (isIndexableHtmlPage(p) && blank(p.canonical) ? {} : null);
const canonicalOther: PageCheckFn = (p) => {
  if (!isHtmlPage(p)) return null;
  const c = canonicalElsewhere(p);
  return c ? { canonical: cut(c) } : null;
};

/** Contrôle sur la cible de la canonical ; cible absente de env.targets = inconnue = pas de problème. */
const canonicalTargetCheck =
  (bad: (t: TargetPage) => CheckDetail | null): PageCheckFn =>
  (p, env) => {
    if (!isHtmlPage(p)) return null;
    const c = canonicalElsewhere(p);
    if (!c) return null;
    const t = canonicalTarget(c, env);
    if (!t) return null;
    const d = bad(t);
    return d ? { canonical: cut(c), ...d } : null;
  };

const canonicalToError = canonicalTargetCheck((t) => (isErrorPage(t) ? { statusCode: t.statusCode, fetchError: t.fetchError ? cut(t.fetchError) : null } : null));
const canonicalToRedirect = canonicalTargetCheck((t) =>
  t.redirectChain.length > 0 || isRedirectStatus(t.statusCode) ? { statusCode: t.statusCode, redirects: t.redirectChain.length } : null,
);
const canonicalToNoindex = canonicalTargetCheck((t) => (isNoindex(t) ? {} : null));

const pageNoindex: PageCheckFn = (p) => (isHtmlPage(p) && isNoindex(p) ? { robots: cut(p.robotsMeta ?? p.xRobotsTag ?? "") } : null);
const pageNofollow: PageCheckFn = (p) => (isHtmlPage(p) && isNofollow(p) ? { robots: cut(p.robotsMeta ?? p.xRobotsTag ?? "") } : null);

const contentThin: PageCheckFn = (p, _e, params) => {
  if (!isIndexableHtmlPage(p) || p.wordCount == null) return null;
  const min = num(params, "minWords", 200);
  return p.wordCount < min ? { words: p.wordCount, minWords: min } : null;
};

const imagesWithoutAlt: PageCheckFn = (p) =>
  isHtmlPage(p) && p.imagesWithoutAlt > 0 ? { withoutAlt: p.imagesWithoutAlt, total: p.imagesCount } : null;

const pagespeedScoreLow: PageCheckFn = (_p, env, params) => {
  const v = env.speed?.labScore;
  const min = num(params, "minScore", 50);
  return v != null && v < min ? { score: v, minScore: min } : null;
};
const pagespeedLcpPoor: PageCheckFn = (_p, env, params) => {
  const v = env.speed?.cruxLcpMs;
  const max = num(params, "maxMs", 4000);
  return v != null && v > max ? { lcpMs: v, maxMs: max } : null;
};
const pagespeedInpPoor: PageCheckFn = (_p, env, params) => {
  const v = env.speed?.cruxInpMs;
  const max = num(params, "maxMs", 500);
  return v != null && v > max ? { inpMs: v, maxMs: max } : null;
};
const pagespeedClsPoor: PageCheckFn = (_p, env, params) => {
  const v = env.speed?.cruxCls;
  const max = num(params, "maxCls", 0.25);
  return v != null && v > max ? { cls: v, maxCls: max } : null;
};

export const PAGE_CHECKS_C: PageCheckRegistry = {
  "title-missing": titleMissing,
  "title-duplicate": duplicate((p) => p.title, (e) => e.duplicates.title),
  "title-too-short": titleTooShort,
  "title-too-long": titleTooLong,
  "description-missing": descriptionMissing,
  "description-duplicate": duplicate((p) => p.metaDescription, (e) => e.duplicates.description),
  "description-too-short": descriptionTooShort,
  "description-too-long": descriptionTooLong,
  "h1-missing": h1Missing,
  "h1-too-long": h1TooLong,
  "h1-duplicate": duplicate((p) => p.h1, (e) => e.duplicates.h1),
  "h1-multiple": h1Multiple,
  "canonical-missing": canonicalMissing,
  "canonical-other": canonicalOther,
  "canonical-to-error": canonicalToError,
  "canonical-to-redirect": canonicalToRedirect,
  "canonical-to-noindex": canonicalToNoindex,
  "page-noindex": pageNoindex,
  "page-nofollow": pageNofollow,
  "content-thin": contentThin,
  "content-duplicate": duplicate((p) => p.contentHash, (e) => e.duplicates.content),
  "images-without-alt": imagesWithoutAlt,
  "pagespeed-score-low": pagespeedScoreLow,
  "pagespeed-lcp-poor": pagespeedLcpPoor,
  "pagespeed-inp-poor": pagespeedInpPoor,
  "pagespeed-cls-poor": pagespeedClsPoor,
};
