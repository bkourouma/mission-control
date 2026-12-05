/**
 * Robot d'exploration de l'audit technique : orchestre la collecte des faits du site (robots.txt, sitemaps,
 * HTTPS), l'exploration page par page (maillage, sitemap, liste d'adresses), l'extraction, le poids des ressources, la sonde des
 * liens externes et l'écriture par lots dans le magasin.
 *
 * Principes :
 * - UNE requête à la fois, toutes requêtes confondues, espacées d'au moins `1000 / requestsPerSecond` ms (et du Crawl-delay de
 *   robots.txt s'il est plus grand) : le récupérateur donné aux autres modules attend son tour avant chaque requête ;
 * - mémoire bornée : le robot ne garde qu'un ensemble d'adresses vues, une file et le lot en cours (50 pages) ; les pages vont au
 *   magasin au fur et à mesure ;
 * - aucune erreur de récupération ne fait échouer l'audit : elle devient la ligne de la page (`fetchError`) ;
 * - le robot n'appelle que `ctx.fetcher` (domaine du site) et `ctx.externalFetcher` (sonde des liens externes).
 */
import { createExternalProber } from "./crawl-external";
import { collectSiteFacts } from "./crawl-facts";
import type { CertificateInfo } from "./crawl-facts-cert";
import { decodeHtml, extractHtml, type ExtractedHtml } from "./crawl-html";
import type {
  CrawlContext,
  CrawlLimits,
  CrawlResult,
  FinalizeLinksResult,
  FollowResult,
  GuardedFetcher,
  PageBatchItem,
  ScopeMatcher,
} from "./crawl-types";
import { FetchGuardError } from "./fetch-guard";
import { compileUrlRules, createScopeMatcher, createUrlNormalizer } from "./crawl-url";
import { MAX_REQUESTS_PER_SECOND } from "./types-settings";
import type { AuditLinkData, AuditPageData } from "./types";

/** Plafonds techniques par défaut (surchargeables par `ctx.limits`). */
export const DEFAULT_CRAWL_LIMITS: CrawlLimits = {
  maxInternalLinksPerPage: 1_000,
  maxExternalLinksPerPage: 100,
  batchSize: 50,
  htmlMaxBytes: 5 * 1024 * 1024,
  requestTimeoutMs: 15_000,
  maxRedirectHops: 10,
  maxSitemapUrls: 50_000,
  maxResourceProbes: 3_000,
  maxResourcesPerPage: 60,
  maxExternalProbes: 200,
  timeBudgetMs: 3 * 60 * 60 * 1000,
};

/** Durée maximale par défaut d'une exploration : un seul audit tourne à la fois pour toute l'instance. */
export const CRAWL_TIME_BUDGET_MS = 3 * 60 * 60 * 1000;

/**
 * Points d'entrée pour les TESTS seulement (jamais alimentés par des réglages) : un site de test est servi en http sur un port local,
 * alors que le robot part de « https://<domaine>/ ».
 */
export type CrawlTestOverrides = {
  /** Remplace l'origine du site (robots.txt, sitemaps) et, par défaut, l'adresse de départ. */
  originUrl?: string;
  startUrl?: string;
  /** Remplace l'inspection réelle du certificat (qui ouvre une connexion TLS). */
  certificateInspector?: (host: string) => Promise<CertificateInfo>;
};

const HTML_ACCEPT = "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5";
const RESOURCE_CACHE_MAX = 5_000;
const RESOURCE_PROBE_TIMEOUT_MS = 8_000;
const MAX_CRAWL_DELAY_SECONDS = 30; // un Crawl-delay démesuré ne doit pas figer l'audit
const PROGRESS_EVERY_MS = 1_000;
const MIN_KNOWN_URLS = 50_000;

/** Nombre de pages lisible en français, séparateur de milliers compris (« 5 000 »). */
export function formatPageCount(n: number): string {
  return n.toLocaleString("fr-FR");
}

/** Durée lisible en français (« 3 h », « 1 h 30 », « 45 min »). */
function formatDuration(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m}`;
}

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// ───────────── Politesse ─────────────

/** Cadenceur : `pace()` attend que l'intervalle depuis le début de la requête précédente soit écoulé. */
function createPacer(sleep: (ms: number) => Promise<void>, now: () => number, initialIntervalMs: number) {
  let interval = initialIntervalMs;
  let lastStart = Number.NEGATIVE_INFINITY;
  return {
    setInterval(ms: number) {
      interval = ms;
    },
    async pace(): Promise<void> {
      const wait = lastStart + interval - now();
      if (wait > 0) await sleep(wait);
      lastStart = now();
    },
  };
}

/** Récupérateur qui attend son tour (cadenceur) avant chaque requête. */
function pacedFetcher(inner: GuardedFetcher, pace: () => Promise<void>): GuardedFetcher {
  return {
    async fetchOnce(req) {
      await pace();
      return inner.fetchOnce(req);
    },
    async fetchFollow(req, opts) {
      await pace();
      return inner.fetchFollow(req, opts);
    },
    assertAllowed: (url) => inner.assertAllowed(url),
  };
}

// ───────────── File ─────────────

type QueueItem = { url: string; depth: number | null };

/** File FIFO sans décalage coûteux (tête mobile, compactée de temps en temps). */
class Fifo<T> {
  private items: T[] = [];
  private head = 0;
  push(x: T): void {
    this.items.push(x);
  }
  shift(): T | undefined {
    if (this.head >= this.items.length) return undefined;
    const x = this.items[this.head];
    this.head++;
    if (this.head > 1024 && this.head * 2 > this.items.length) {
      this.items = this.items.slice(this.head);
      this.head = 0;
    }
    return x;
  }
  get size(): number {
    return this.items.length - this.head;
  }
}

// ───────────── Aides ─────────────

function emptyPage(url: string, depth: number | null, inSitemap: boolean, blockedByRobots: boolean, crawledAt: Date): AuditPageData {
  return {
    url,
    finalUrl: null,
    statusCode: null,
    redirectChain: [],
    depth,
    responseMs: null,
    htmlBytes: null,
    cssBytes: null,
    jsBytes: null,
    imageBytes: null,
    contentType: null,
    title: null,
    titleLength: null,
    metaDescription: null,
    metaDescriptionLength: null,
    h1: null,
    h1Count: 0,
    canonical: null,
    robotsMeta: null,
    xRobotsTag: null,
    indexable: true,
    blockedByRobots,
    hreflang: [],
    lang: null,
    internalLinksOut: 0,
    externalLinksOut: 0,
    brokenLinksOut: 0,
    inlinks: 0,
    imagesCount: 0,
    imagesWithoutAlt: 0,
    schemaTypes: [],
    schemaItems: null,
    mixedContentCount: 0,
    schemaInvalidCount: 0,
    inSitemap,
    linkRank: null,
    wordCount: null,
    contentHash: null,
    simhash: null,
    securityHeaders: null,
    imagesLegacyFormat: null,
    imagesWithoutSize: null,
    rendered: false,
    fetchError: null,
    crawledAt,
  };
}

/** Message français sans secret pour une erreur de récupération. */
function fetchErrorMessage(error: unknown): string {
  if (error instanceof FetchGuardError) return error.message;
  return "La page n'a pas pu être récupérée (erreur réseau).";
}

function looksLikeHtml(contentType: string | null, body: Buffer): boolean {
  if (contentType) return /html/i.test(contentType);
  const head = body.subarray(0, 512).toString("utf8").replace(/^﻿/, "").trimStart().toLowerCase();
  return head.startsWith("<!doctype html") || head.startsWith("<html");
}

function is2xx(status: number | null): boolean {
  return status !== null && status >= 200 && status < 300;
}

function zeroLinks(): FinalizeLinksResult {
  return { storedLinks: 0, internalLinks: 0, brokenInternalLinks: 0, orphanPages: 0 };
}

// ───────────── Robot ─────────────

/** Nombre maximal d'adresses de pages tronquées gardées dans le résultat. */
const MAX_TRUNCATED_URLS = 20;

export async function runCrawl(ctx: CrawlContext, overrides: CrawlTestOverrides = {}): Promise<CrawlResult> {
  const limits: CrawlLimits = { ...DEFAULT_CRAWL_LIMITS, ...ctx.limits };
  const { settings, store } = ctx;
  const sleep = ctx.sleep ?? realSleep;
  const now = ctx.now ?? Date.now;
  const startedAt = now();
  const timeBudgetMs = Number.isFinite(limits.timeBudgetMs) && limits.timeBudgetMs > 0 ? limits.timeBudgetMs : CRAWL_TIME_BUDGET_MS;
  const maxPages = Math.max(1, Math.floor(settings.maxPages));
  const batchSize = Math.max(1, Math.floor(limits.batchSize));
  const knownCap = Math.max(maxPages * 20, MIN_KNOWN_URLS);

  // Politesse : débit demandé, plafonné ; le Crawl-delay de robots.txt (si on le respecte) peut le ralentir.
  const rps = Number.isFinite(settings.requestsPerSecond) && settings.requestsPerSecond > 0 ? Math.min(settings.requestsPerSecond, MAX_REQUESTS_PER_SECOND) : 2;
  const baseIntervalMs = 1000 / rps;
  const pacer = createPacer(sleep, now, baseIntervalMs);
  const pace = () => pacer.pace();
  const fetcher = pacedFetcher(ctx.fetcher, pace);
  // Vérification HTTP vers HTTPS : récupérateur sans identifiants (le mot de passe ne part jamais en clair), à défaut le principal.
  const httpCheckFetcher = pacedFetcher(ctx.plainFetcher ?? ctx.fetcher, pace);

  // Portée, normalisation, règles.
  const baseScope = createScopeMatcher(ctx.site);
  const scope: ScopeMatcher = {
    ...baseScope,
    originUrl: overrides.originUrl ?? baseScope.originUrl,
    startUrl: overrides.startUrl ?? overrides.originUrl ?? baseScope.startUrl,
  };
  const normalize = createUrlNormalizer({ stripParams: settings.stripParams });
  const rulesAllow = compileUrlRules(settings.includeRules, settings.excludeRules);

  // 1. Faits du site. `respectRobots: true` toujours : on veut la vraie règle de robots.txt même quand on choisit de ne pas la suivre
  // (la colonne `blockedByRobots` la reflète) ; c'est ce robot-ci qui décide ensuite de la suivre ou non.
  const collected = await collectSiteFacts({
    fetcher,
    httpCheckFetcher,
    site: ctx.site,
    scope,
    normalize,
    respectRobots: true,
    maxSitemapUrls: limits.maxSitemapUrls,
    ...(overrides.certificateInspector ? { certificateInspector: overrides.certificateInspector } : {}),
  });
  const { facts, robots, sitemapUrls } = collected;
  let effectiveCrawlDelayS = 0; // Crawl-delay réellement appliqué (secondes, plafonné)
  if (settings.respectRobots && robots.crawlDelay !== null && robots.crawlDelay > 0) {
    effectiveCrawlDelayS = Math.min(robots.crawlDelay, MAX_CRAWL_DELAY_SECONDS);
    pacer.setInterval(Math.max(baseIntervalMs, Math.min(robots.crawlDelay, MAX_CRAWL_DELAY_SECONDS) * 1000));
  }

  const prober = createExternalProber({ fetcher: ctx.externalFetcher, max: limits.maxExternalProbes, pace });

  // 2. État de l'exploration (bornée : ensemble des adresses vues + file + lot en cours).
  const known = new Map<string, 0 | 1>(); // 0 : connue (sitemap, liste) mais pas encore en file ; 1 : en file ou explorée
  const queue = new Fifo<QueueItem>();
  let limitReached = false;
  let stoppedByTimeBudget = false;
  let itemsTaken = 0; // adresses sorties de la file (explorées ou bloquées par robots.txt)
  let pagesCrawled = 0;
  let resourceProbes = 0;
  const truncated = { count: 0, urls: [] as string[] }; // pages au HTML coupé à htmlMaxBytes (20 adresses au plus : mémoire bornée)
  let batch: PageBatchItem[] = [];
  let lastProgressAt = Number.NEGATIVE_INFINITY;
  const resourceCache = new Map<string, number>();

  const report = async (): Promise<void> => {
    lastProgressAt = now();
    if (!ctx.onProgress) return;
    try {
      await ctx.onProgress({ pagesDiscovered: known.size, pagesCrawled });
    } catch {
      // un suivi défaillant ne doit pas arrêter l'audit
    }
  };
  const flush = async (): Promise<void> => {
    if (batch.length === 0) return;
    const items = batch;
    batch = [];
    await store.savePages(items);
    await report();
  };

  /** Met une adresse en file (une seule fois). Les adresses connues du sitemap passent de « connue » à « en file ». */
  const enqueue = (url: string, depth: number | null): void => {
    const state = known.get(url);
    if (state === 1) return;
    if (state === undefined) {
      if (known.size >= knownCap) {
        limitReached = true;
        return;
      }
    }
    known.set(url, 1);
    queue.push({ url, depth });
  };
  /** Enregistre une adresse du sitemap ou de la liste, à explorer plus tard (profondeur inconnue). */
  const registerPending = (url: string): void => {
    if (known.has(url)) return;
    if (known.size >= knownCap) {
      limitReached = true;
      return;
    }
    known.set(url, 0);
  };

  const startUrl = normalize(scope.startUrl) ?? normalize(scope.originUrl);
  if (!startUrl) throw new Error("L'adresse de départ du site est illisible.");
  enqueue(startUrl, 0); // la page de départ est toujours explorée, quelles que soient les règles

  if (settings.sourceSitemap) {
    for (const url of sitemapUrls) if (scope.inScope(url) && rulesAllow(url)) registerPending(url);
  }
  const listUrls: string[] = [];
  if (settings.sourceUrlList) {
    for (const raw of settings.urlList) {
      const url = normalize(raw);
      if (!url || !scope.inDomain(url) || !scope.inScope(url) || !rulesAllow(url)) continue;
      listUrls.push(url);
      registerPending(url);
    }
  }
  const pendingOrder = (function* (): Generator<string> {
    if (settings.sourceSitemap) yield* sitemapUrls;
    yield* listUrls;
  })();

  /** Prochaine adresse à explorer : la file des liens d'abord, puis le sitemap et la liste. */
  const nextItem = (): QueueItem | null => {
    const fromQueue = queue.shift();
    if (fromQueue) return fromQueue;
    for (;;) {
      const step = pendingOrder.next();
      if (step.done) return null;
      if (known.get(step.value) === 0) {
        known.set(step.value, 1);
        return { url: step.value, depth: null };
      }
    }
  };
  // ───── Poids des ressources ─────

  async function resourceSize(url: string): Promise<number | null> {
    const cached = resourceCache.get(url);
    if (cached !== undefined) return cached;
    if (resourceProbes >= limits.maxResourceProbes) return null; // budget épuisé : seul le cache sert
    resourceProbes++;
    let size = 0;
    try {
      const res = await fetcher.fetchOnce({ url, method: "HEAD", timeoutMs: Math.min(limits.requestTimeoutMs, RESOURCE_PROBE_TIMEOUT_MS) });
      size = res.status < 400 && res.contentLength !== null ? res.contentLength : 0;
    } catch {
      size = 0; // erreur : la ressource compte 0 et l'exploration continue
    }
    if (resourceCache.size >= RESOURCE_CACHE_MAX) {
      const oldest = resourceCache.keys().next();
      if (!oldest.done) resourceCache.delete(oldest.value);
    }
    resourceCache.set(url, size);
    return size;
  }

  async function measureResources(page: AuditPageData, resources: ExtractedHtml["resources"]): Promise<void> {
    const sums = { css: 0, js: 0, images: 0 };
    const measured = { css: false, js: false, images: false };
    let remaining = Math.max(0, limits.maxResourcesPerPage);
    for (const kind of ["css", "js", "images"] as const) {
      for (const url of resources[kind]) {
        if (remaining <= 0) break;
        if (!scope.inDomain(url)) continue;
        remaining--;
        const size = await resourceSize(url);
        if (size === null) continue;
        sums[kind] += size;
        measured[kind] = true;
      }
    }
    const any = measured.css || measured.js || measured.images;
    page.cssBytes = measured.css ? sums.css : any ? 0 : null;
    page.jsBytes = measured.js ? sums.js : any ? 0 : null;
    page.imageBytes = measured.images ? sums.images : any ? 0 : null;
  }

  // ───── Une page ─────

  async function buildLinks(url: string, extracted: ExtractedHtml): Promise<AuditLinkData[]> {
    const internal = extracted.links.filter((l) => l.isInternal);
    const external = extracted.links.filter((l) => !l.isInternal);
    // Deux plafonds séparés ; internalLinksOut / externalLinksOut viennent de l'extraction, avant plafond (exacts).
    // Les sondes de statut ne portent que sur les liens externes conservés.
    const kept = [
      ...internal.slice(0, Math.max(0, limits.maxInternalLinksPerPage)),
      ...external.slice(0, Math.max(0, limits.maxExternalLinksPerPage)),
    ];
    const out: AuditLinkData[] = [];
    for (const l of kept) {
      let toStatus: number | null = null;
      // Lien externe : on lit le code de la cible, sauf pour un autre dossier du site lui-même (hôte du site, jamais sondé ici).
      if (!l.isInternal && !scope.inDomain(l.toUrl)) toStatus = await prober.statusOf(l.toUrl);
      out.push({ fromUrl: url, toUrl: l.toUrl, toPageUrl: null, isInternal: l.isInternal, nofollow: l.nofollow, anchor: l.anchor, toStatus });
    }
    return out;
  }

  /** Renseigne la ligne depuis l'extraction. */
  function applyExtraction(page: AuditPageData, x: ExtractedHtml, status: number): void {
    page.title = x.title;
    page.titleLength = x.titleLength;
    page.metaDescription = x.metaDescription;
    page.metaDescriptionLength = x.metaDescriptionLength;
    page.h1 = x.h1;
    page.h1Count = x.h1Count;
    page.canonical = x.canonical;
    page.robotsMeta = x.robotsMeta;
    page.xRobotsTag = x.xRobotsTag;
    page.hreflang = x.hreflang;
    page.lang = x.lang;
    page.internalLinksOut = x.internalLinksOut;
    page.externalLinksOut = x.externalLinksOut;
    page.imagesCount = x.imagesCount;
    page.imagesWithoutAlt = x.imagesWithoutAlt;
    page.schemaTypes = x.schemaTypes;
    page.schemaItems = x.schemaItems;
    page.schemaInvalidCount = x.schemaInvalidCount;
    page.mixedContentCount = x.mixedContentCount;
    page.wordCount = x.wordCount;
    page.contentHash = x.contentHash;
    page.simhash = x.simhash;
    page.securityHeaders = x.securityHeaders;
    page.imagesLegacyFormat = x.imagesLegacyFormat;
    page.imagesWithoutSize = x.imagesWithoutSize;
    page.indexable = is2xx(status) && !x.noindex;
  }

  async function processUrl(item: QueueItem): Promise<PageBatchItem> {
    const { url, depth } = item;
    const crawledAt = new Date(now());
    const inSitemap = sitemapUrls.has(url);
    const blocked = !robots.isAllowed(url);
    const page = emptyPage(url, depth, inSitemap, blocked, crawledAt);
    if (settings.respectRobots && blocked) return { page, links: [] }; // aucune requête

    pagesCrawled++;
    let result: FollowResult;
    try {
      result = await fetcher.fetchFollow(
        { url, maxBytes: limits.htmlMaxBytes, timeoutMs: limits.requestTimeoutMs, accept: HTML_ACCEPT },
        { maxHops: limits.maxRedirectHops },
      );
    } catch (error) {
      page.fetchError = fetchErrorMessage(error);
      page.indexable = false;
      return { page, links: [] };
    }

    const res = result.response;
    const redirected = result.chain.length > 0;
    page.statusCode = redirected ? result.chain[0].status : res.status;
    page.redirectChain = result.chain;
    page.finalUrl = normalize(result.finalUrl) ?? result.finalUrl;
    page.responseMs = res.elapsedMs;
    if (result.loop) page.fetchError = "Boucle de redirections.";
    else if (result.tooManyRedirects) page.fetchError = `Trop de redirections (${result.chain.length} sauts).`;
    page.indexable = is2xx(page.statusCode);

    if (redirected) {
      // La page redirige : sa cible est explorée à part (même profondeur) et porte son propre statut ; rien n'est extrait ici.
      if (!result.loop && !result.tooManyRedirects && result.leftDomain === null && page.finalUrl && scope.inScope(page.finalUrl) && rulesAllow(page.finalUrl)) {
        enqueue(page.finalUrl, depth);
      }
      return { page, links: [] };
    }

    const contentType = res.headers["content-type"] ?? null;
    page.contentType = contentType;
    page.htmlBytes = res.bodyBytes;
    const pageUrl = page.finalUrl ?? url;
    const isHtml = looksLikeHtml(contentType, res.body);

    if (!is2xx(res.status) || !isHtml) {
      // Erreur HTTP ou ressource non HTML : pas d'extraction ; seul l'en-tête X-Robots-Tag est lu (directive noindex).
      const header = extractHtml({ html: "", pageUrl, headers: res.headers, normalize, inScope: scope.inScope });
      page.xRobotsTag = header.xRobotsTag;
      page.indexable = is2xx(res.status) && !header.noindex;
      return { page, links: [] };
    }

    if (res.truncated) {
      truncated.count++;
      if (truncated.urls.length < MAX_TRUNCATED_URLS) truncated.urls.push(pageUrl);
    }

    // Page HTML en 2xx : le HTML brut, ou le DOM rendu si le rendu JavaScript est actif et réussit.
    let html = decodeHtml(res.body, contentType ?? undefined);
    if (ctx.renderer) {
      try {
        await pace(); // le navigateur fait lui-même des requêtes : il prend son tour
        const rendered = await ctx.renderer.render(pageUrl, { timeoutMs: limits.requestTimeoutMs });
        html = rendered.html;
        page.rendered = true;
      } catch {
        page.rendered = false; // échec du rendu : on garde le HTML brut, la page n'échoue pas
      }
    }
    const extracted = extractHtml({ html, pageUrl, headers: res.headers, normalize, inScope: scope.inScope });
    applyExtraction(page, extracted, res.status);

    await measureResources(page, extracted.resources);
    const links = await buildLinks(url, extracted);

    if (settings.sourceSite) {
      const childDepth = depth === null ? null : depth + 1;
      for (const l of extracted.links) {
        if (l.isInternal && rulesAllow(l.toUrl)) enqueue(l.toUrl, childDepth);
      }
    }
    return { page, links };
  }

  // 3. Boucle principale.
  let canceled = false;
  try {
    for (;;) {
      if (ctx.shouldCancel && (await ctx.shouldCancel())) {
        canceled = true;
        break;
      }
      if (now() - startedAt >= timeBudgetMs) {
        // Budget de temps épuisé : on ne lance plus de requête (la précédente est terminée) ; l'audit reste un succès partiel.
        if (queue.size > 0 || known.size > itemsTaken) stoppedByTimeBudget = true;
        break;
      }
      const item = nextItem();
      if (!item) break;
      itemsTaken++;
      if (pagesCrawled >= maxPages) {
        limitReached = true; // il restait au moins cette adresse
        break;
      }
      batch.push(await processUrl(item));
      if (batch.length >= batchSize) await flush();
      else if (now() - lastProgressAt >= PROGRESS_EVERY_MS) await report();
    }
    await flush();
  } catch (error) {
    try {
      await flush(); // les résultats déjà obtenus restent écrits
    } catch {
      // l'erreur d'origine est plus utile que celle de l'écriture
    }
    throw error;
  }

  // 4. Fin : liens (sauf annulation) et bilan.
  const links = canceled ? zeroLinks() : await store.finalizeLinks();
  facts.crawl = { limitReached, sitemapTruncated: collected.sitemapTruncated, resourceProbes, robotsRespected: settings.respectRobots, renderJs: settings.renderJs };
  if (stoppedByTimeBudget) {
    facts.crawl.stoppedByTimeBudget = true;
    facts.crawl.pagesNotCrawled = Math.max(0, known.size - itemsTaken);
    limitReached = true;
    facts.crawl.limitReached = true;
  }
  // Le Crawl-delay appliqué rend-il l'exploration complète impossible dans le budget ?
  const expectedPages = Math.min(maxPages, known.size);
  if (effectiveCrawlDelayS > 0 && effectiveCrawlDelayS * 1000 * expectedPages > timeBudgetMs) {
    const spaced = formatPageCount(expectedPages);
    facts.crawl.crawlDelayIncompatible = `Le Crawl-delay du robots.txt (${effectiveCrawlDelayS} s) ne permet pas d'explorer ${spaced} pages en ${formatDuration(timeBudgetMs)} : l'exploration sera partielle.`;
  }

  return {
    outcome: canceled ? "canceled" : "completed",
    pagesDiscovered: known.size,
    pagesCrawled,
    limitReached,
    externalProbes: prober.count,
    truncatedPages: truncated,
    facts,
    links,
  };
}
