/**
 * Faits du site (lot 1 « seo-audit ») : robots.txt, sitemaps, redirection HTTP vers HTTPS et certificat. Nourrit les contrôles de
 * portée « site » du catalogue (Robots.txt, HTTPS, sitemap manquant). Aucune erreur levée : un échec devient un fait (statut, erreur).
 */
import type { AuditSiteFactsExtended, CrawlSite, GuardedFetcher, RobotsAccess, ScopeMatcher, UrlNormalizer } from "./crawl-types";
import { inspectCertificate, type CertificateInfo } from "./crawl-facts-cert";
import { aiBotsBlocked, blocksAll, createRobotsAccess, crawlDelayFor, describeFetchError, loadRobots } from "./robots";
import { AUDIT_BOT_TOKEN } from "./crawl-types";
import { loadSitemaps, sitemapCandidates } from "./sitemap";

export type CollectSiteFactsInput = {
  fetcher: GuardedFetcher;
  /**
   * Récupérateur SANS identifiants (même domaine) pour la vérification HTTP → HTTPS : le mot de passe ne doit jamais partir en clair.
   * Défaut : `fetcher` (qui, de toute façon, n'envoie les identifiants que sur https : voir fetch-guard.ts).
   */
  httpCheckFetcher?: GuardedFetcher;
  site: CrawlSite;
  scope: ScopeMatcher;
  normalize: UrlNormalizer;
  respectRobots: boolean;
  maxSitemapUrls: number;
  certificateInspector?: (host: string) => Promise<CertificateInfo>;
};

export type CollectSiteFactsResult = {
  facts: AuditSiteFactsExtended;
  robots: RobotsAccess;
  sitemapUrls: Set<string>;
  sitemapTruncated: boolean;
};

const ROBOTS_TEXT_LIMIT = 20_000;
const SYNTAX_ERRORS_LIMIT = 20;

/** Adresses Sitemap déclarées, rendues absolues et dédoublonnées (les valeurs illisibles sont ignorées). */
function resolveDeclared(declared: string[], originUrl: string): string[] {
  const out: string[] = [];
  for (const raw of declared) {
    try {
      const u = new URL(raw, originUrl);
      if (u.protocol !== "http:" && u.protocol !== "https:") continue;
      const href = u.toString();
      if (!out.includes(href)) out.push(href);
    } catch {
      // adresse illisible : ignorée
    }
  }
  return out;
}

/** HTTP → HTTPS : on demande `http://<hôte>/` et on suit les redirections. Seulement si le site est en https. */
async function checkHttpToHttps(fetcher: GuardedFetcher, originUrl: string): Promise<NonNullable<AuditSiteFactsExtended["http"]>> {
  const none = { homeHttpStatus: null, redirectsToHttps: null, redirectStatus: null, error: null };
  let origin: URL;
  try {
    origin = new URL(originUrl);
  } catch {
    return none;
  }
  if (origin.protocol !== "https:") return none;
  try {
    const result = await fetcher.fetchFollow({ url: `http://${origin.host}/`, method: "GET", maxBytes: 64 * 1024, accept: "text/html,*/*;q=0.5" }, { maxHops: 5 });
    const first = result.chain[0] ?? null;
    const target = result.leftDomain ?? result.finalUrl;
    return {
      homeHttpStatus: first ? first.status : result.response.status,
      redirectStatus: first ? first.status : null,
      redirectsToHttps: first !== null && /^https:/i.test(target),
      error: null,
    };
  } catch (error) {
    return { homeHttpStatus: null, redirectsToHttps: null, redirectStatus: null, error: `La version HTTP du site n'a pas pu être testée (${describeFetchError(error)}).` };
  }
}

/** Charge robots.txt et les sitemaps, teste HTTP → HTTPS et le certificat, et assemble les faits du site. Ne lève jamais. */
export async function collectSiteFacts(input: CollectSiteFactsInput): Promise<CollectSiteFactsResult> {
  const { fetcher, site, scope, normalize, respectRobots, maxSitemapUrls } = input;

  // 1. robots.txt
  const robotsLoad = await loadRobots(fetcher, scope.originUrl);
  const parsed = robotsLoad.parsed;
  const present = robotsLoad.status !== null && robotsLoad.status >= 200 && robotsLoad.status < 300 && !robotsLoad.isHtml;
  const sitemapsDeclared = parsed ? resolveDeclared(parsed.sitemaps, scope.originUrl) : [];

  // 2. sitemaps (déclarés, sinon candidats par défaut)
  const loaded = await loadSitemaps({
    fetcher,
    starts: sitemapCandidates(scope.originUrl, sitemapsDeclared),
    declared: sitemapsDeclared,
    normalize,
    inScope: scope.inScope,
    maxUrls: maxSitemapUrls,
  });

  // 3. HTTP → HTTPS et certificat (seulement si le site est en https)
  const http = await checkHttpToHttps(input.httpCheckFetcher ?? fetcher, scope.originUrl);
  let certificate: AuditSiteFactsExtended["certificate"] = null;
  let httpsHost: string | null = null;
  try {
    const origin = new URL(scope.originUrl);
    if (origin.protocol === "https:") httpsHost = origin.hostname;
  } catch {
    httpsHost = null;
  }
  if (httpsHost) {
    const inspector = input.certificateInspector ?? ((host: string) => inspectCertificate(host));
    try {
      certificate = await inspector(httpsHost);
    } catch {
      certificate = { valid: false, validUntil: null, hostnameMatch: null, subjectNames: [], issuer: null, error: "Le certificat n'a pas pu être inspecté." };
    }
  }

  const facts: AuditSiteFactsExtended = {
    scopeDomain: site.domain,
    robotsTxt: {
      present,
      valid: present && parsed !== null && parsed.syntaxErrors.length === 0,
      text: robotsLoad.text === null ? null : robotsLoad.text.slice(0, ROBOTS_TEXT_LIMIT),
      status: robotsLoad.status,
      bytes: robotsLoad.bytes,
      fetchError: robotsLoad.fetchError,
      isHtml: robotsLoad.isHtml,
      syntaxErrors: parsed ? parsed.syntaxErrors.slice(0, SYNTAX_ERRORS_LIMIT) : [],
      sitemapsDeclared,
      crawlDelay: crawlDelayFor(parsed, AUDIT_BOT_TOKEN),
      blocksAll: blocksAll(parsed),
      aiBots: aiBotsBlocked(parsed),
    },
    sitemaps: loaded.sitemaps,
    httpRedirectsToHttps: http.redirectsToHttps ?? null,
    certificate,
    http,
  };

  const robots: RobotsAccess = respectRobots ? createRobotsAccess(parsed) : { isAllowed: () => true, crawlDelay: null };
  return { facts, robots, sitemapUrls: loaded.urls, sitemapTruncated: loaded.truncated };
}
