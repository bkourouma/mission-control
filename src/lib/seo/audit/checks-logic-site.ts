/**
 * Contrôles de site (audit technique) : robots.txt, certificat, redirection HTTPS, sitemap, hreflang, balisage Organization.
 * Fonctions pures ; `null` = pas de problème (ou donnée non vérifiée : le plus prudent est de ne rien signaler).
 * Les champs étendus de site-facts.ts sont lus en priorité ; à défaut, repli sur l'analyse du texte de robots.txt.
 */
import type { CheckDetail, SecurityHeaderKey, SiteCheckEnv, SiteCheckFn, SiteCheckRegistry } from "./checks-logic-types";
import { isAgentFullyBlocked, parseRobotsTxt, type ParsedRobots } from "./checks-logic-robots";
import type { AiBotId, AuditSiteFactsExtended } from "./site-facts";

const DAY_MS = 86_400_000;
const MAX_TEXT = 200;

type Robots = AuditSiteFactsExtended["robotsTxt"];

function cut(text: string): string {
  return text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) : text;
}

/** Robots.txt analysé à partir du texte (repli quand un champ étendu manque). */
function parsedOf(facts: AuditSiteFactsExtended): ParsedRobots {
  return parseRobotsTxt(facts.robotsTxt.text ?? "");
}

function norm(url: string): string {
  return url.trim().replace(/\/+$/, "").toLowerCase();
}

/** Erreur serveur ou réseau sur robots.txt : le fichier est illisible, pas absent. */
function isUnreadable(r: Robots): boolean {
  return (typeof r.status === "number" && r.status >= 500) || (typeof r.fetchError === "string" && r.fetchError !== "");
}

/** Absent = ni présent, ni illisible (5xx, réseau), ni HTML renvoyé ; un 404 ou l'absence de réponse documentée est « absent ». */
const robotsMissing: SiteCheckFn = (facts) => {
  const r = facts.robotsTxt;
  if (r.present || isUnreadable(r) || r.isHtml === true) return null;
  return {};
};

const robotsInvalid: SiteCheckFn = (facts) => {
  const r = facts.robotsTxt;
  const detail: CheckDetail = {};
  if (r.isHtml === true) detail.htmlRenvoye = true;
  if (typeof r.status === "number" && r.status >= 500) detail.codeHttp = r.status;
  if (typeof r.fetchError === "string" && r.fetchError !== "") detail.erreurReseau = cut(r.fetchError);
  if (r.present) {
    const parsed = parsedOf(facts);
    if (parsed.looksLikeHtml) detail.htmlRenvoye = true;
    if (r.valid === false) detail.rejeteParLeVerificateur = true;
    // Le robot d'exploration a déjà jugé la syntaxe : un tableau, même vide, fait foi. Notre analyseur ne sert que si le champ est absent.
    const fromFacts = Array.isArray(r.syntaxErrors);
    const count = fromFacts ? (r.syntaxErrors?.length ?? 0) : parsed.invalidLines.length;
    if (count > 0) {
      detail.lignesInvalides = count;
      detail.exemples = fromFacts
        ? (r.syntaxErrors ?? []).slice(0, 3).map((e) => ({ ligne: e.line, texte: cut(e.text) }))
        : parsed.invalidLines.slice(0, 3).map((l) => ({ ligne: l.line, texte: cut(l.text), motif: l.reason }));
    }
  }
  return Object.keys(detail).length > 0 ? detail : null;
};

const robotsBlocksAll: SiteCheckFn = (facts) => {
  const r = facts.robotsTxt;
  if (!r.present) return null;
  const parsed = parsedOf(facts);
  const agents = ["*", "Googlebot"].filter((a) => isAgentFullyBlocked(parsed, a));
  const blocked = typeof r.blocksAll === "boolean" ? r.blocksAll : agents.length > 0;
  return blocked ? { agents: agents.length > 0 ? agents : ["*"] } : null;
};

function declaredOf(facts: AuditSiteFactsExtended): string[] {
  return facts.robotsTxt.sitemapsDeclared ?? parsedOf(facts).sitemaps;
}

const robotsSitemapNotDeclared: SiteCheckFn = (facts) => (facts.robotsTxt.present && declaredOf(facts).length === 0 ? {} : null);

/** Sitemap déclaré (declaredInRobots, ou adresse présente dans la déclaration) mais non lu. Pas d'entrée = inconnu = rien. */
const robotsSitemapUnreachable: SiteCheckFn = (facts) => {
  if (!facts.robotsTxt.present) return null;
  const declared = declaredOf(facts).map(norm);
  const bad = facts.sitemaps.filter((s) => s.found === false && (s.declaredInRobots === true || declared.includes(norm(s.url))));
  if (bad.length === 0) return null;
  return {
    sitemaps: bad.slice(0, 10).map((s) => ({
      url: cut(s.url),
      ...(s.status != null ? { status: s.status } : {}),
      ...(s.error ? { erreur: cut(s.error) } : {}),
    })),
    total: bad.length,
  };
};

const robotsCrawlDelay: SiteCheckFn = (facts) => {
  const r = facts.robotsTxt;
  if (!r.present) return null;
  // Référence : le fait du robot (nombre positif = problème ; 0 ou null = aucun). Le texte n'est lu que si le champ est absent.
  if (r.crawlDelay !== undefined) return typeof r.crawlDelay === "number" && r.crawlDelay > 0 ? { secondes: r.crawlDelay } : null;
  const first = parsedOf(facts).crawlDelays[0];
  return first ? { valeur: cut(first.value), agent: first.agent } : null;
};

const robotsTooLarge: SiteCheckFn = (facts, _env, params) => {
  const r = facts.robotsTxt;
  if (!r.present) return null;
  const max = params.maxBytes ?? 512_000;
  const bytes = typeof r.bytes === "number" ? r.bytes : new TextEncoder().encode(r.text ?? "").length;
  return bytes > max ? { octets: bytes, maxBytes: max } : null;
};

function aiCheck(id: AiBotId, agent: string): SiteCheckFn {
  return (facts) => {
    const r = facts.robotsTxt;
    if (!r.present) return null;
    const flag = r.aiBots?.[id];
    const blocked = typeof flag === "boolean" ? flag : isAgentFullyBlocked(parsedOf(facts), agent);
    return blocked ? { agent } : null;
  };
}

// --- Certificat ---------------------------------------------------------------------------------------------------
// Un certificat invalide fait échouer la connexion : le fait est dans certificate.error / valid, rien de plus à signaler ici.

function nameCovers(pattern: string, host: string): boolean {
  const p = pattern.trim().toLowerCase();
  const h = host.trim().toLowerCase();
  if (p === h) return true;
  if (p.startsWith("*.")) {
    const suffix = p.slice(1); // « .exemple.com »
    return h.length > suffix.length && h.endsWith(suffix) && !h.slice(0, h.length - suffix.length).includes(".");
  }
  return false;
}

const certExpired: SiteCheckFn = (facts, env) => {
  const c = facts.certificate;
  if (!c || !c.validUntil) return null;
  return c.validUntil.getTime() < env.now.getTime() ? { expireLe: c.validUntil.toISOString() } : null;
};

const certExpiringSoon: SiteCheckFn = (facts, env, params) => {
  const c = facts.certificate;
  if (!c || !c.validUntil) return null;
  const days = params.days ?? 30;
  const remainingMs = c.validUntil.getTime() - env.now.getTime();
  if (remainingMs < 0) return null; // déjà expiré : signalé par cert-expired
  if (remainingMs >= days * DAY_MS) return null;
  return { joursRestants: Math.floor(remainingMs / DAY_MS), expireLe: c.validUntil.toISOString() };
};

const certHostnameMismatch: SiteCheckFn = (facts) => {
  const c = facts.certificate;
  if (!c) return null;
  if (c.hostnameMatch === false) return { domaine: facts.scopeDomain };
  const names = c.subjectNames;
  if (Array.isArray(names) && names.length > 0 && facts.scopeDomain) {
    const hosts = [facts.scopeDomain, `www.${facts.scopeDomain}`];
    const covered = names.some((n) => typeof n === "string" && hosts.some((h) => nameCovers(n, h)));
    if (!covered) return { domaine: facts.scopeDomain, noms: names.slice(0, 10).map((n) => cut(String(n))) };
  }
  return null;
};

// --- Redirection HTTP vers HTTPS ------------------------------------------------------------------------------------

const httpNoRedirect: SiteCheckFn = (facts, env) =>
  env.site.isHttps && (facts.httpRedirectsToHttps === false || facts.http?.redirectsToHttps === false) ? {} : null;

const httpRedirectTemporary: SiteCheckFn = (facts) => {
  if (facts.httpRedirectsToHttps === false || facts.http?.redirectsToHttps === false) return null;
  if (facts.httpRedirectsToHttps !== true && facts.http?.redirectsToHttps !== true) return null;
  const status = facts.http?.redirectStatus;
  return typeof status === "number" && [302, 303, 307].includes(status) ? { code: status } : null;
};

/**
 * Site non servi en HTTPS : le site a été exploré (au moins une page), son accueil est en http et aucun fait n'indique
 * que http:// redirige vers https://. Un audit sans page ne déclenche rien (on ne sait pas comment le site est servi).
 */
const siteNotHttps: SiteCheckFn = (facts, env) => {
  if (env.site.isHttps || env.stats.pagesCrawled <= 0) return null;
  if (facts.http?.redirectsToHttps === true || facts.httpRedirectsToHttps === true) return null;
  return { pagesExplorees: env.stats.pagesCrawled };
};

// --- Sitemap, hreflang, balisage -----------------------------------------------------------------------------------

const sitemapMissing: SiteCheckFn = (facts) => (facts.sitemaps.some((s) => s.found) ? null : {});

function primaryLangs(env: SiteCheckEnv): string[] {
  return [...new Set(env.stats.distinctLangs.map((l) => l.trim().toLowerCase()).filter((l) => l && l !== "x-default"))];
}

const hreflangMissingMultilingual: SiteCheckFn = (_facts, env) => {
  const langs = primaryLangs(env);
  return langs.length >= 2 && env.stats.pagesWithHreflang === 0 ? { langues: langs.slice(0, 10) } : null;
};

const siteNoOrganizationSchema: SiteCheckFn = (_facts, env) =>
  env.stats.pagesCrawled > 0 && env.stats.pagesWithOrganizationSchema === 0 ? { pagesExplorees: env.stats.pagesCrawled } : null;

/**
 * Adresses connues de Search Console (impressions sur 28 jours) mais absentes de l'audit. Muet sans données, et muet si l'exploration
 * est partielle (maxPages atteint, budget de temps épuisé, sitemap tronqué) : on ne peut alors rien conclure d'une absence.
 */
const gscKnownNotCrawled: SiteCheckFn = (facts, env) => {
  const g = env.gscUnseen;
  if (!g || g.count <= 0 || g.urls.length === 0) return null;
  const crawl = facts.crawl;
  if (crawl?.limitReached === true || crawl?.stoppedByTimeBudget === true || crawl?.sitemapTruncated === true) return null;
  return { count: g.count, windowStart: g.windowStart, windowEnd: g.windowEnd, urls: g.urls.slice(0, 50).map((u) => ({ url: cut(u.url), impressions: u.impressions, clicks: u.clicks })) };
};

/**
 * En-tête de sécurité absent : une occurrence par audit. Se déclenche si au moins une page mesurée (HTML 2xx ; HSTS : pages HTTPS) n'a pas
 * l'en-tête. Détail : { pages (sans l'en-tête), measuredPages (mesurées), sampleUrls (10 au plus) }. Aucune donnée agrégée = muet.
 */
const headerMissing =
  (key: SecurityHeaderKey): SiteCheckFn =>
  (_facts, env) => {
    const s = env.security?.[key];
    if (!s || !(s.pages > 0)) return null;
    return { pages: s.pages, measuredPages: s.measuredPages, sampleUrls: s.sampleUrls.slice(0, 10).map(cut) };
  };

export const SITE_CHECKS: SiteCheckRegistry = {
  "robots-missing": robotsMissing,
  "robots-invalid": robotsInvalid,
  "robots-blocks-all": robotsBlocksAll,
  "robots-sitemap-not-declared": robotsSitemapNotDeclared,
  "robots-sitemap-unreachable": robotsSitemapUnreachable,
  "robots-crawl-delay": robotsCrawlDelay,
  "robots-too-large": robotsTooLarge,
  "robots-ai-gptbot-blocked": aiCheck("gptbot", "GPTBot"),
  "robots-ai-claudebot-blocked": aiCheck("claudebot", "ClaudeBot"),
  "robots-ai-perplexitybot-blocked": aiCheck("perplexitybot", "PerplexityBot"),
  "robots-ai-google-extended-blocked": aiCheck("google-extended", "Google-Extended"),
  "robots-ai-ccbot-blocked": aiCheck("ccbot", "CCBot"),
  "cert-expired": certExpired,
  "cert-expiring-soon": certExpiringSoon,
  "cert-hostname-mismatch": certHostnameMismatch,
  "http-no-redirect-to-https": httpNoRedirect,
  "http-redirect-temporary": httpRedirectTemporary,
  "site-not-https": siteNotHttps,
  "sitemap-missing": sitemapMissing,
  "hreflang-missing-multilingual": hreflangMissingMultilingual,
  "site-no-organization-schema": siteNoOrganizationSchema,
  "gsc-known-not-crawled": gscKnownNotCrawled,
  "security-hsts-missing": headerMissing("hsts"),
  "security-csp-missing": headerMissing("csp"),
  "security-x-content-type-options-missing": headerMissing("xContentTypeOptions"),
  "security-frame-protection-missing": headerMissing("xFrameOptions"),
  "security-referrer-policy-missing": headerMissing("referrerPolicy"),
};
