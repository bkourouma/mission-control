/**
 * Moteur Preflight technique unifié pour les pages web / prévisualisations de PR avant mise en ligne.
 *
 * Réutilise les briques durcies de l'audit :
 *  - `createGuardedFetcher` (anti-SSRF, DNS pinned, ports 80/443, corps et délais bornés) ;
 *  - `decodeHtml` / `extractHtml` (extraction HTML en flux via htmlparser2) ;
 *  - `loadRobots` / `loadSitemaps` / `sitemapCandidates` ;
 *  - `isValidHreflangCode`, `isAgentAllowed`.
 *
 * Règle de verdict : « error » demande une preuve (code 404, 410, 5xx confirmé, noindex lu…). Ce qui n'a pas pu être vérifié (délai,
 * accès refusé à notre robot, lecture partielle) est signalé par `inconclusive` et ne condamne jamais la page.
 *
 * Tout contenu externe (HTML, en-têtes, URLs) est traité strictement comme de la donnée, borné en taille et en temps.
 * Aucune écriture DB, aucun appel WordPress, aucun appel DataForSEO.
 */
import { Parser } from "htmlparser2";
import { normalizeHost } from "@/lib/search";
import { isValidHreflangCode } from "@/lib/seo/audit/checks-logic-pages-b";
import { decodeHtml, extractHtml } from "@/lib/seo/audit/crawl-html";
import type { FetchRequest, FollowResult, GuardedFetcher } from "@/lib/seo/audit/crawl-types";
import { createUrlNormalizer } from "@/lib/seo/audit/crawl-url";
import { createGuardedFetcher, FetchGuardError, isBlockedAddress } from "@/lib/seo/audit/fetch-guard";
import { blocksAll, describeFetchError, isAgentAllowed, loadRobots } from "@/lib/seo/audit/robots";
import { loadSitemaps, sitemapCandidates } from "@/lib/seo/audit/sitemap";
import { domainAliasesFor } from "@/lib/seo/superviseur/blog/site-profiles";
import { readIndexingDirectives } from "./robots-directives";
import {
  PREFLIGHT_CHECK_IDS,
  type PreflightCheckId,
  type PreflightCheckResult,
  type PreflightReport,
  type PreflightSite,
  type PreflightSummary,
} from "./types";
import { pageUrlKey, samePage } from "./url-compare";

// ───────────── Constantes ─────────────

/** Délai global du contrôle. */
export const PREFLIGHT_TIMEOUT_MS = 20_000;
/** Délai de lecture de la page contrôlée. */
export const PREFLIGHT_MAIN_TIMEOUT_MS = 10_000;
/** Délai de chaque sonde secondaire (lien, sitemap, canonique, hreflang) : une adresse lente ne doit pas épuiser le délai global. */
export const PREFLIGHT_PROBE_TIMEOUT_MS = 5_000;
/** Attente avant la seconde lecture d'une page en 5xx ou injoignable. */
export const PREFLIGHT_RETRY_DELAY_MS = 500;
/** Requêtes simultanées au plus, tous contrôles confondus : les sites contrôlés sont de petits serveurs en production. */
export const PREFLIGHT_TOTAL_CONCURRENCY = 4;
export const PREFLIGHT_MAX_INTERNAL_LINKS = 50;
export const PREFLIGHT_CONCURRENCY = 3;
export const PREFLIGHT_MAX_HREFLANG_TARGETS = 10;
export const PREFLIGHT_HTML_MAX_BYTES = 2 * 1024 * 1024;
export const PREFLIGHT_MAX_REDIRECTS = 5;
export const PREFLIGHT_MAX_SITEMAP_URLS = 50_000;
export const PREFLIGHT_USER_AGENT = "MissionControl-Preflight/1.0";

const MAX_DETAIL_URL = 300;
const MAX_DETAIL_TEXT = 200;
const MAX_RAW_HREFLANG_ENTRIES = 500;
const MAX_DETAIL_CODES = 20;
/** Réponses passagères ou propres à notre robot pour la page contrôlée : rien ne prouve qu'elle est cassée pour les visiteurs. */
export const INCONCLUSIVE_PAGE_STATUSES: ReadonlySet<number> = new Set([403, 408, 425, 429, 502, 503, 504]);
/** Erreurs réseau passagères ou propres à l'instant du contrôle (un certificat invalide, lui, est un vrai défaut). */
const TRANSIENT_ERROR_CODES = new Set(["TIMEOUT", "CONNECT", "DNS", "ABORTED", "NETWORK"]);

// ───────────── Options ─────────────

export interface PreflightOptions {
  /** Récupérateur injectable (tests unitaires déterministes ou preview locale PR). */
  fetcher?: GuardedFetcher;
  /** URLs du sitemap injectables (court-circuite le téléchargement du sitemap). */
  sitemapUrls?: readonly string[];
  /**
   * Adresse de production attendue quand `targetUrl` est une préversion. La canonique, le sitemap et les retours hreflang sont
   * comparés à cette adresse ; les liens absolus vers la production sont lus sur la préversion.
   */
  publicUrl?: string;
  /** Alias de domaines supplémentaires autorisés (en plus du domaine du site et de ses alias officiels). */
  domainAliases?: readonly string[];
  /** Autorise un port non standard sur l'URL cible (réservé aux previews locales avec fetcher injecté). Défaut : false. */
  allowNonStandardPort?: boolean;
  /** Autorise une adresse IP locale/privée sur l'URL cible (réservé aux previews locales avec fetcher injecté). Défaut : false. */
  allowPrivateAddress?: boolean;
  /** Timeout global en ms (défaut : 20 000 ms). */
  timeoutMs?: number;
  /** Délai d'une sonde secondaire en ms (défaut : 5 000 ms). */
  probeTimeoutMs?: number;
  /** Attente avant la seconde lecture de la page (défaut : 500 ms). */
  retryDelayMs?: number;
  /** Plafond de liens internes sondés (défaut : 50). */
  maxInternalLinks?: number;
  /** Concurrence maximale des sondes d'un même contrôle (défaut : 3), dans la limite globale de 4 requêtes. */
  concurrency?: number;
  /** Plafond de cibles hreflang sondées (défaut : 10). */
  maxHreflangTargets?: number;
  /** Horloge injectable (tests). */
  now?: () => Date;
  /** Signal d'annulation externe optionnel. */
  signal?: AbortSignal;
}

export type TargetUrlValidation =
  | { ok: true; url: string; host: string; allowedHosts: Set<string> }
  | { ok: false; reason: string };

// ───────────── Utilitaires purs ─────────────

function clip(value: string | null | undefined, max = MAX_DETAIL_TEXT): string {
  const text = (value ?? "").trim();
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function clipUrl(url: string): string {
  return clip(url, MAX_DETAIL_URL);
}

function lowercaseHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    const key = k.toLowerCase();
    out[key] = out[key] ? `${out[key]}, ${v}` : v;
  }
  return out;
}

function looksLikeHtmlResponse(headers: Record<string, string>, body: Buffer): boolean {
  const ct = (headers["content-type"] ?? "").trim().toLowerCase();
  if (!ct) return true;
  if (ct.includes("text/html") || ct.includes("application/xhtml+xml")) return true;
  if (body.length > 0 && /^\s*<(?:!doctype\s+html|html\b)/i.test(body.subarray(0, 128).toString("latin1"))) {
    return ct === "application/octet-stream";
  }
  return false;
}

/** Ensemble des hôtes normalisés (sans www.) autorisés pour un site : domaine principal, alias officiels et alias optionnels. */
export function allowedHostsForSite(site: Pick<PreflightSite, "domain">, extraAliases?: readonly string[]): Set<string> {
  const hosts = new Set<string>();
  const primary = normalizeHost(site.domain);
  if (primary) hosts.add(primary);
  for (const alias of domainAliasesFor(site.domain)) {
    const h = normalizeHost(alias);
    if (h) hosts.add(h);
  }
  for (const alias of extraAliases ?? []) {
    const h = normalizeHost(alias);
    if (h) hosts.add(h);
  }
  return hosts;
}

/**
 * Valide l'URL cible du preflight : URL http(s) absolue, sans identifiants, port 80/443 (sauf option locale),
 * appartenant au domaine du site ou à l'un de ses alias autorisés.
 */
export function validatePreflightTargetUrl(
  site: Pick<PreflightSite, "domain">,
  rawUrl: string,
  opts: Pick<PreflightOptions, "domainAliases" | "allowNonStandardPort" | "allowPrivateAddress"> = {},
): TargetUrlValidation {
  const trimmed = (rawUrl ?? "").trim();
  if (!trimmed) return { ok: false, reason: "L'adresse de la page est obligatoire." };
  if (trimmed.length > 2048) return { ok: false, reason: "L'adresse de la page est trop longue (2048 caractères au plus)." };

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: "L'adresse de la page n'est pas une URL absolue valide." };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, reason: "Protocole refusé : seules les adresses http et https sont autorisées." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: "Adresse refusée : les identifiants dans l'URL ne sont pas autorisés." };
  }
  const port = parsed.port ? Number(parsed.port) : parsed.protocol === "https:" ? 443 : 80;
  if (!opts.allowNonStandardPort && port !== 80 && port !== 443) {
    return { ok: false, reason: `Port ${port} non autorisé (seuls les ports 80 et 443 sont acceptés).` };
  }

  const bareHost = parsed.hostname.replace(/^\[|\]$/g, "");
  if (!bareHost) return { ok: false, reason: "Nom d'hôte absent de l'URL." };
  if (!opts.allowPrivateAddress) {
    // Bloque les IP littérales non publiques dès la validation d'entrée (complète le garde DNS).
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(bareHost) || bareHost.includes(":")) {
      if (isBlockedAddress(bareHost)) {
        return { ok: false, reason: "Adresse IP non publique refusée." };
      }
    }
  }

  const allowedHosts = allowedHostsForSite(site, opts.domainAliases);
  const host = normalizeHost(parsed.hostname);
  if (!host || !allowedHosts.has(host)) {
    return { ok: false, reason: "L'adresse n'appartient pas au domaine du site ni à l'un de ses alias autorisés." };
  }

  parsed.hash = "";
  return { ok: true, url: parsed.href, host, allowedHosts };
}

/**
 * Vrai si l'en-tête X-Robots-Tag interdit l'indexation à Google : `noindex`, `none` ou `unavailable_after` dépassé.
 * En-têtes multiples fusionnés : voir `robots-directives.ts`.
 */
export function hasXRobotsNoindex(rawHeader: string | null | undefined, now?: Date): boolean {
  return readIndexingDirectives(rawHeader, now).blocked;
}

interface RawLinkMetadata {
  canonicalPresent: boolean;
  canonicalRawHref: string | null;
  hreflangEntries: Array<{ lang: string; rawHref: string }>;
}

/**
 * Extrait les attributs bruts des balises `<link rel="canonical">` et `<link rel="alternate" hreflang="...">`
 * sans résoudre les URLs relatives (nécessaire pour rejeter une canonique relative ou détecter les doublons exacts).
 */
function extractRawLinkMetadata(html: string): RawLinkMetadata {
  let canonicalPresent = false;
  let canonicalRawHref: string | null = null;
  const hreflangEntries: Array<{ lang: string; rawHref: string }> = [];

  const parser = new Parser(
    {
      onopentag(name, attribs) {
        if (name !== "link") return;
        const relTokens = (attribs.rel ?? "").toLowerCase().split(/\s+/).filter(Boolean);
        if (!canonicalPresent && relTokens.includes("canonical")) {
          canonicalPresent = true;
          canonicalRawHref = attribs.href !== undefined ? attribs.href.trim() : null;
        }
        if (
          relTokens.includes("alternate") &&
          attribs.hreflang !== undefined &&
          attribs.hreflang.trim() !== "" &&
          hreflangEntries.length < MAX_RAW_HREFLANG_ENTRIES
        ) {
          hreflangEntries.push({
            lang: attribs.hreflang.trim(),
            rawHref: (attribs.href ?? "").trim(),
          });
        }
      },
    },
    { decodeEntities: true },
  );

  try {
    parser.write(html);
    parser.end();
  } catch {
    /* HTML malformé : on conserve ce qui a déjà été extrait */
  }
  return { canonicalPresent, canonicalRawHref, hreflangEntries };
}

function hostOfUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return normalizeHost(u.hostname);
  } catch {
    return null;
  }
}

function isTimeoutError(err: unknown): boolean {
  if (err instanceof FetchGuardError && err.code === "TIMEOUT") return true;
  if (err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError")) return true;
  const code = typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  return code === "TIMEOUT" || code === "ABORT_ERR";
}

function errorCodeOf(err: unknown): string {
  return err instanceof FetchGuardError ? err.code : isTimeoutError(err) ? "TIMEOUT" : "NETWORK";
}

/** Verdict d'un code de réponse : seuls 404, 410 et 5xx (hors 503) prouvent qu'une adresse est cassée. */
function statusVerdict(status: number): "ok" | "broken" | "unverifiable" {
  if (status === 404 || status === 410 || (status >= 500 && status !== 503)) return "broken";
  return status === 0 || status >= 400 ? "unverifiable" : "ok";
}

/** Écart toléré entre les minuteries et l'horloge : une sonde bornée par le délai global peut être coupée juste avant lui. */
const DEADLINE_SKEW_MS = 25;

/** File d'attente commune : au plus `max` tâches en cours à la fois, servies dans l'ordre d'arrivée. */
function createLimiter(max: number): <T>(task: () => Promise<T>) => Promise<T> {
  let running = 0;
  const waiting: Array<() => void> = [];
  return async (task) => {
    if (running >= max) await new Promise<void>((resolve) => waiting.push(resolve));
    else running++;
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next(); // la place est transmise telle quelle : `running` ne change pas
      else running--;
    }
  };
}

/** Borne une promesse dans le temps, même si le récupérateur injecté ignore `timeoutMs`. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new FetchGuardError("TIMEOUT", `Délai dépassé (${ms} ms).`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal, timeoutMessage: string): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(
      signal.reason instanceof Error ? signal.reason : new FetchGuardError("TIMEOUT", timeoutMessage),
    );
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(signal.reason instanceof Error ? signal.reason : new FetchGuardError("TIMEOUT", timeoutMessage));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

async function runWithConcurrency<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
  const limit = Math.max(1, Math.min(concurrency, items.length));
  let cursor = 0;
  const runners = Array.from({ length: limit }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      await worker(items[idx]!, idx);
    }
  });
  await Promise.all(runners);
}

function summarizeChecks(checks: PreflightCheckResult[]): PreflightSummary {
  let errors = 0;
  let warnings = 0;
  let passed = 0;
  for (const c of checks) {
    if (c.status === "error") errors++;
    else if (c.status === "warn") warnings++;
    else if (c.status === "pass") passed++;
  }
  return { errors, warnings, passed };
}

function buildReport(
  url: string,
  checkedAt: string,
  httpStatus: number | null,
  checks: PreflightCheckResult[],
  opts: { truncated?: boolean; publicUrl?: string | null } = {},
): PreflightReport {
  const summary = summarizeChecks(checks);
  const failures = checks.filter((c) => c.status === "error");
  return {
    url,
    ...(opts.publicUrl ? { publicUrl: opts.publicUrl } : {}),
    checkedAt,
    passed: failures.length === 0,
    inconclusive: failures.length > 0 && failures.every((c) => c.inconclusive === true),
    httpStatus,
    checks,
    summary,
    ...(opts.truncated ? { truncated: true } : {}),
  };
}

/** Rapport d'une page illisible : `http_status` en erreur, tous les autres contrôles ignorés. */
function buildUnreadableReport(
  url: string,
  checkedAt: string,
  httpStatus: number | null,
  http: Omit<PreflightCheckResult, "id" | "status">,
  skipReason: string,
  opts: { truncated?: boolean; publicUrl?: string | null } = {},
): PreflightReport {
  const checks = PREFLIGHT_CHECK_IDS.map(
    (id): PreflightCheckResult => (id === "http_status" ? { id, status: "error", ...http } : skippedCheck(id, skipReason)),
  );
  return buildReport(url, checkedAt, httpStatus, checks, opts);
}

function skippedCheck(id: PreflightCheckId, reason: string): PreflightCheckResult {
  return { id, status: "skipped", message: reason };
}

// ───────────── Moteur Preflight ─────────────

/**
 * Exécute les contrôles techniques unifiés sur `targetUrl` :
 *  1. HTTP 200 sans erreur réseau ni redirection hors domaine (`http_status`, relu une fois si la réponse est passagère) ;
 *  2. Indexabilité complète (`noindex_meta`, `noindex_header`, `robots_txt`, `canonical`) ;
 *  3. Présence dans le sitemap (`sitemap`), jamais bloquante : Google n'exige pas qu'une page y figure pour l'indexer ;
 *  4. Liens internes sortants (`internal_links`, max 50, HEAD puis GET de confirmation dès 400) ;
 *  5. Balises `hreflang` valides, sans doublon et réciproques (`hreflang`, max 10 cibles).
 */
export async function runPagePreflight(
  site: PreflightSite,
  targetUrl: string,
  opts: PreflightOptions = {},
): Promise<PreflightReport> {
  const now = opts.now ?? (() => new Date());
  const checkedAt = now().toISOString();
  const timeoutMs = Math.max(1, opts.timeoutMs ?? PREFLIGHT_TIMEOUT_MS);
  const probeTimeoutMs = Math.max(1, opts.probeTimeoutMs ?? PREFLIGHT_PROBE_TIMEOUT_MS);
  const retryDelayMs = Math.max(0, opts.retryDelayMs ?? PREFLIGHT_RETRY_DELAY_MS);
  const maxInternalLinks = Math.max(0, opts.maxInternalLinks ?? PREFLIGHT_MAX_INTERNAL_LINKS);
  const concurrency = Math.max(1, opts.concurrency ?? PREFLIGHT_CONCURRENCY);
  const maxHreflangTargets = Math.max(0, opts.maxHreflangTargets ?? PREFLIGHT_MAX_HREFLANG_TARGETS);

  const validation = validatePreflightTargetUrl(site, targetUrl, {
    domainAliases: opts.domainAliases,
    allowNonStandardPort: opts.allowNonStandardPort,
    allowPrivateAddress: opts.allowPrivateAddress,
  });

  const invalidReport = (message: string): PreflightReport =>
    buildUnreadableReport(
      clipUrl(targetUrl),
      checkedAt,
      null,
      { message },
      "Contrôle ignoré car l'URL cible est invalide ou hors domaine.",
    );
  if (!validation.ok) return invalidReport(validation.reason);

  const { url: normalizedTargetUrl, allowedHosts } = validation;

  /** Adresse de production attendue ; null quand la page lue est déjà celle de production. */
  let publicUrl: string | null = null;
  if (opts.publicUrl !== undefined) {
    const publicValidation = validatePreflightTargetUrl(site, opts.publicUrl);
    if (!publicValidation.ok) return invalidReport(`Adresse de production attendue refusée : ${publicValidation.reason}`);
    if (!samePage(publicValidation.url, normalizedTargetUrl, { ignoreProtocol: true })) publicUrl = publicValidation.url;
  }
  const urlNormalizer = createUrlNormalizer({ stripParams: [] });
  const isAllowedUrl = (raw: string): boolean => {
    const h = hostOfUrl(raw);
    return h !== null && allowedHosts.has(h);
  };

  // Timeout global via AbortController
  const controller = new AbortController();
  const timeoutMessage = `Délai global du preflight dépassé (${Math.round(timeoutMs / 1000)} s).`;
  const deadline = Date.now() + timeoutMs;
  let globalTimedOut = false;

  const timer = setTimeout(() => {
    globalTimedOut = true;
    controller.abort(new FetchGuardError("TIMEOUT", timeoutMessage));
  }, timeoutMs);

  const onExternalAbort = () => {
    controller.abort(opts.signal?.reason ?? new FetchGuardError("ABORTED", "Preflight annulé."));
  };
  if (opts.signal) {
    if (opts.signal.aborted) onExternalAbort();
    else opts.signal.addEventListener("abort", onExternalAbort, { once: true });
  }

  const remainingMs = (): number => Math.max(1, deadline - Date.now());
  const isAborted = (): boolean => globalTimedOut || controller.signal.aborted || Date.now() >= deadline;

  // Cache de fetchers gardés par hôte (uniquement si aucun fetcher n'est injecté).
  const mainTimeoutMs = Math.min(PREFLIGHT_MAIN_TIMEOUT_MS, timeoutMs);
  const guardedByHost = new Map<string, GuardedFetcher>();
  const getDefaultFetcherForHost = (host: string): GuardedFetcher => {
    const existing = guardedByHost.get(host);
    if (existing) return existing;
    const created = createGuardedFetcher({
      domain: host,
      userAgent: PREFLIGHT_USER_AGENT,
      defaultTimeoutMs: probeTimeoutMs,
      totalTimeoutMs: mainTimeoutMs,
      defaultMaxBytes: PREFLIGHT_HTML_MAX_BYTES,
    });
    guardedByHost.set(host, created);
    return created;
  };

  const limit = createLimiter(PREFLIGHT_TOTAL_CONCURRENCY);
  /** Toute requête passe ici : place dans la file commune, délai propre à la sonde, arrêt au délai global. */
  const bounded = <T>(requestedMs: number | undefined, run: (budgetMs: number) => Promise<T>): Promise<T> =>
    raceWithAbort(
      limit(() => {
        if (isAborted()) return Promise.reject(new FetchGuardError("TIMEOUT", timeoutMessage));
        const ownMs = requestedMs ?? probeTimeoutMs;
        const leftMs = remainingMs();
        const budgetMs = Math.min(ownMs, leftMs);
        return withTimeout(run(budgetMs), budgetMs).catch((err: unknown) => {
          // Budget fixé par le délai global : c'est lui qui vient d'expirer, même si sa propre minuterie n'est pas encore tombée.
          if (leftMs <= ownMs && isTimeoutError(err) && remainingMs() <= DEADLINE_SKEW_MS) globalTimedOut = true;
          throw err;
        });
      }),
      controller.signal,
      timeoutMessage,
    );

  const wrapWithDeadline = (base: GuardedFetcher): GuardedFetcher => ({
    fetchOnce: (req) => bounded(req.timeoutMs, (timeoutMs) => base.fetchOnce({ ...req, timeoutMs })),
    fetchFollow: (req, followOpts) =>
      bounded(req.timeoutMs, (timeoutMs) => base.fetchFollow({ ...req, timeoutMs }, followOpts)),
    assertAllowed: (url) => raceWithAbort(base.assertAllowed(url), controller.signal, timeoutMessage),
  });

  /**
   * Suit une URL dans le périmètre des hôtes autorisés (domaine + alias) en conservant les garanties anti-SSRF
   * (redirections entre alias autorisés suivies, toute redirection hors domaine refusée).
   */
  async function fetchWithinAllowedHosts(
    rawUrl: string,
    req: Omit<FetchRequest, "url"> = {},
    maxHops = PREFLIGHT_MAX_REDIRECTS,
  ): Promise<FollowResult> {
    if (opts.fetcher) {
      const wrapped = wrapWithDeadline(opts.fetcher);
      return wrapped.fetchFollow({ ...req, url: rawUrl }, { maxHops });
    }

    const totalChain: FollowResult["chain"] = [];
    const visited = new Set<string>();
    let current = rawUrl;

    for (;;) {
      const h = hostOfUrl(current);
      if (!h || !allowedHosts.has(h)) {
        throw new FetchGuardError("OUT_OF_SCOPE", "Adresse hors du domaine du site.");
      }
      visited.add(current);
      const hopsLeft = Math.max(0, maxHops - totalChain.length);
      const wrapped = wrapWithDeadline(getDefaultFetcherForHost(h));
      const result = await wrapped.fetchFollow({ ...req, url: current }, { maxHops: hopsLeft });
      totalChain.push(...result.chain);

      if (result.leftDomain) {
        const nextHost = hostOfUrl(result.leftDomain);
        if (nextHost && allowedHosts.has(nextHost)) {
          if (visited.has(result.leftDomain)) {
            return { ...result, chain: totalChain, loop: true, leftDomain: null };
          }
          if (totalChain.length > maxHops) {
            return { ...result, chain: totalChain, tooManyRedirects: true, leftDomain: null };
          }
          current = result.leftDomain;
          continue;
        }
      }
      return { ...result, chain: totalChain };
    }
  }

  /** Vrai si l'accueil du site répond (même par une erreur 4xx) : une page en 5xx est alors cassée, et non le site en panne. */
  async function siteAnswers(pageUrl: string): Promise<boolean> {
    const home = new URL("/", pageUrl).href;
    if (samePage(home, pageUrl)) return false;
    try {
      const res = await fetchWithinAllowedHosts(home, { method: "GET", maxBytes: 1 });
      return res.response.status > 0 && res.response.status < 500;
    } catch {
      return false;
    }
  }

  /**
   * Récupère une cible hreflang (même domaine, alias ou autre domaine public en mode anti-SSRF).
   */
  async function fetchHreflangTarget(rawUrl: string): Promise<FollowResult> {
    if (opts.fetcher) {
      return wrapWithDeadline(opts.fetcher).fetchFollow(
        { url: rawUrl, method: "GET", maxBytes: PREFLIGHT_HTML_MAX_BYTES },
        { maxHops: PREFLIGHT_MAX_REDIRECTS },
      );
    }
    const h = hostOfUrl(rawUrl);
    if (!h) throw new FetchGuardError("BAD_URL", "Adresse hreflang invalide.");
    if (allowedHosts.has(h)) {
      return fetchWithinAllowedHosts(rawUrl, { method: "GET", maxBytes: PREFLIGHT_HTML_MAX_BYTES });
    }
    return wrapWithDeadline(getDefaultFetcherForHost(h)).fetchFollow(
      { url: rawUrl, method: "GET", maxBytes: PREFLIGHT_HTML_MAX_BYTES },
      { maxHops: PREFLIGHT_MAX_REDIRECTS },
    );
  }

  let truncated = false;

  try {
    // ───────── 1. Contrôle HTTP 200 ─────────
    // Une réponse 5xx ou une connexion coupée est relue une fois : un redémarrage de serveur ne dure que quelques instants.
    let mainFollow: FollowResult | null = null;
    let mainError: unknown = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt > 0) {
        if (remainingMs() <= retryDelayMs) break;
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
        if (isAborted()) break;
      }
      try {
        mainFollow = await fetchWithinAllowedHosts(normalizedTargetUrl, {
          method: "GET",
          maxBytes: PREFLIGHT_HTML_MAX_BYTES,
          timeoutMs: mainTimeoutMs,
        });
        mainError = null;
        if (mainFollow.response.status < 500) break;
      } catch (err) {
        mainFollow = null;
        mainError = err;
        if (isTimeoutError(err) || !TRANSIENT_ERROR_CODES.has(errorCodeOf(err))) break;
      }
    }

    if (!mainFollow) {
      const timedOut = globalTimedOut || isTimeoutError(mainError);
      const code = timedOut ? "TIMEOUT" : errorCodeOf(mainError);
      return buildUnreadableReport(
        normalizedTargetUrl,
        checkedAt,
        null,
        {
          message: timedOut
            ? `La page n'a pas répondu dans le délai imparti (${Math.round(mainTimeoutMs / 1000)} s) : à revérifier.`
            : `Impossible de récupérer la page (${describeFetchError(mainError)})${TRANSIENT_ERROR_CODES.has(code) ? " : à revérifier" : ""}.`,
          details: { timedOut, reason: code },
          ...(TRANSIENT_ERROR_CODES.has(code) ? { inconclusive: true as const } : {}),
        },
        timedOut
          ? "Contrôle ignoré suite au dépassement du délai."
          : "Contrôle ignoré car la page n'a pas pu être récupérée.",
        { publicUrl },
      );
    }

    const httpStatus = mainFollow.response.status;
    const finalUrl = mainFollow.finalUrl;
    const redirects = mainFollow.chain.length;
    const mainHeaders = lowercaseHeaders(mainFollow.response.headers);
    if (mainFollow.response.truncated) truncated = true;
    const unreadable = (http: Omit<PreflightCheckResult, "id" | "status">, skipReason: string): PreflightReport =>
      buildUnreadableReport(normalizedTargetUrl, checkedAt, httpStatus, http, skipReason, { truncated, publicUrl });

    const finalHost = hostOfUrl(finalUrl);
    if (mainFollow.leftDomain !== null || (finalHost !== null && !allowedHosts.has(finalHost))) {
      return unreadable(
        {
          message: "La page redirige hors du domaine du site.",
          details: { status: httpStatus, leftDomain: clipUrl(mainFollow.leftDomain ?? finalUrl), redirects },
        },
        "Contrôle ignoré car la page redirige hors du domaine du site.",
      );
    }

    if (mainFollow.loop || mainFollow.tooManyRedirects) {
      return unreadable(
        {
          message: mainFollow.loop ? "Boucle de redirections détectée." : "Trop de redirections successives.",
          details: { status: httpStatus, redirects },
        },
        "Contrôle ignoré suite à une erreur de redirection.",
      );
    }

    if (httpStatus !== 200) {
      const inconclusive =
        INCONCLUSIVE_PAGE_STATUSES.has(httpStatus) || (httpStatus >= 500 && !(await siteAnswers(finalUrl)));
      return unreadable(
        {
          message: inconclusive
            ? `La page répond avec le code HTTP ${httpStatus} : site momentanément indisponible ou accès refusé à notre robot, à revérifier.`
            : `La page répond avec le code HTTP ${httpStatus} (200 attendu).`,
          details: { status: httpStatus, finalUrl: clipUrl(finalUrl), redirects },
          ...(inconclusive ? { inconclusive: true as const } : {}),
        },
        `Contrôle ignoré car la page répond HTTP ${httpStatus}.`,
      );
    }

    if (!looksLikeHtmlResponse(mainHeaders, mainFollow.response.body)) {
      return unreadable(
        {
          message: "La page répond HTTP 200 mais le contenu n'est pas un document HTML.",
          details: { status: httpStatus, contentType: clip(mainHeaders["content-type"], 100) },
        },
        "Contrôle ignoré car la réponse n'est pas un document HTML.",
      );
    }

    const movedElsewhere = redirects > 0 && !samePage(finalUrl, normalizedTargetUrl, { ignoreProtocol: true });
    const httpCheck: PreflightCheckResult = {
      id: "http_status",
      status: movedElsewhere ? "warn" : "pass",
      message: movedElsewhere
        ? "L'adresse redirige vers une autre page du site : les contrôles suivants portent sur cette autre page."
        : redirects > 0
          ? "La page répond HTTP 200 après redirection interne."
          : "La page répond HTTP 200.",
      details: {
        status: 200,
        finalUrl: clipUrl(finalUrl),
        redirects,
        ...(movedElsewhere ? { reason: "redirected_elsewhere" } : {}),
      },
    };

    /** Adresses qui désignent la page contrôlée : celle de production en préversion, sinon l'adresse lue et sa destination. */
    const ownUrls = publicUrl ? [publicUrl] : [normalizedTargetUrl, finalUrl];
    const isOwnUrl = (raw: string): boolean => ownUrls.some((own) => samePage(raw, own));
    /** En préversion, une adresse de production se lit sur la préversion : la page ou le lien peut ne pas exister encore en ligne. */
    const readableUrl = (raw: string): string => {
      if (!publicUrl || hostOfUrl(raw) !== hostOfUrl(publicUrl)) return raw;
      const u = new URL(raw);
      return new URL(`${u.pathname}${u.search}`, finalUrl).href;
    };

    // Extraction HTML + attributs bruts <link>
    const htmlText = decodeHtml(mainFollow.response.body, mainHeaders["content-type"]);
    const extracted = extractHtml({
      html: htmlText,
      pageUrl: finalUrl,
      headers: mainHeaders,
      normalize: urlNormalizer,
      inScope: isAllowedUrl,
    });
    const rawLinks = extractRawLinkMetadata(htmlText);
    const pageTruncated = mainFollow.response.truncated;

    const isNoindexPage = (robotsMeta: string | null, headers: Record<string, string>): boolean =>
      readIndexingDirectives(robotsMeta, now()).blocked || hasXRobotsNoindex(headers["x-robots-tag"], now());

    // ───────── 2a. Indexabilité : meta robots / googlebot ─────────
    const metaBlocked = readIndexingDirectives(extracted.robotsMeta, now()).blocked;
    const noindexMetaCheck: PreflightCheckResult = metaBlocked
      ? {
          id: "noindex_meta",
          status: "error",
          message: "La balise meta robots/googlebot interdit l'indexation (noindex, none ou date limite dépassée).",
          details: { robotsMeta: clip(extracted.robotsMeta) },
        }
      : {
          id: "noindex_meta",
          status: "pass",
          message: "Aucune directive noindex dans les balises meta robots.",
          ...(extracted.robotsMeta ? { details: { robotsMeta: clip(extracted.robotsMeta) } } : {}),
        };

    // ───────── 2b. Indexabilité : en-tête HTTP X-Robots-Tag ─────────
    const xRobotsRaw = mainHeaders["x-robots-tag"] ?? null;
    const header = readIndexingDirectives(xRobotsRaw, now());
    const noindexHeaderCheck: PreflightCheckResult = header.blocked
      ? {
          id: "noindex_header",
          status: "error",
          message: header.ambiguous
            ? "L'en-tête HTTP X-Robots-Tag contient un noindex dont la portée est incertaine (plusieurs règles fusionnées) : il peut viser Google."
            : "L'en-tête HTTP X-Robots-Tag interdit l'indexation (noindex, none ou date limite dépassée).",
          details: { xRobotsTag: clip(xRobotsRaw), ...(header.ambiguous ? { ambiguous: true } : {}) },
        }
      : {
          id: "noindex_header",
          status: "pass",
          message: "Aucune directive noindex dans l'en-tête HTTP X-Robots-Tag.",
          ...(xRobotsRaw ? { details: { xRobotsTag: clip(xRobotsRaw) } } : {}),
        };

    // ───────── 2c. Indexabilité : robots.txt (lu une seule fois, partagé avec le contrôle du sitemap) ─────────
    const originUrl = new URL("/", finalUrl).href;
    const siteFetcher: GuardedFetcher = {
      fetchFollow: ({ url, ...rest }, followOpts) =>
        fetchWithinAllowedHosts(readableUrl(url), rest, followOpts?.maxHops ?? PREFLIGHT_MAX_REDIRECTS),
      fetchOnce: async ({ url, ...rest }) => (await fetchWithinAllowedHosts(readableUrl(url), rest, 0)).response,
      assertAllowed: async (url) => {
        if (!isAllowedUrl(url)) throw new FetchGuardError("OUT_OF_SCOPE", "Adresse hors du domaine du site.");
      },
    };
    const robotsLoading = loadRobots(siteFetcher, originUrl); // ne lève jamais

    const evaluateRobotsTxt = async (): Promise<PreflightCheckResult> => {
      const robots = await robotsLoading;
      // Absent (4xx) : aucune restriction. Illisible (réseau, 5xx, 429) : Google suspend l'exploration, mais c'est souvent passager.
      if (robots.status === null || robots.status >= 500 || robots.status === 429) {
        return {
          id: "robots_txt",
          status: "warn",
          message: "Le fichier robots.txt n'a pas pu être lu : à revérifier.",
          inconclusive: true,
          details: { status: robots.status },
        };
      }
      const parsed = robots.parsed;
      const refused = parsed
        ? ownUrls.find((own) => {
            const u = new URL(own);
            return !isAgentAllowed(parsed, "Googlebot", `${u.pathname}${u.search}`);
          })
        : undefined;
      const details = { status: robots.status, blocksAll: blocksAll(parsed) };
      return refused
        ? {
            id: "robots_txt",
            status: "error",
            message: "Le fichier robots.txt interdit à Google d'explorer cette page (Disallow).",
            details: { ...details, url: clipUrl(refused) },
          }
        : { id: "robots_txt", status: "pass", message: "Le fichier robots.txt autorise l'exploration de la page.", details };
    };

    // ───────── 2d. Indexabilité : balise canonique ─────────
    const evaluateCanonical = async (): Promise<PreflightCheckResult> => {
      if (!rawLinks.canonicalPresent || !rawLinks.canonicalRawHref) {
        return {
          id: "canonical",
          status: "error",
          message: "La balise canonique est absente ou vide.",
          details: { reason: "missing" },
        };
      }

      let canonicalParsed: URL;
      try {
        canonicalParsed = new URL(rawLinks.canonicalRawHref);
      } catch {
        return {
          id: "canonical",
          status: "error",
          message: "La balise canonique n'est pas une URL absolue valide.",
          details: { reason: "invalid", rawCanonical: clipUrl(rawLinks.canonicalRawHref) },
        };
      }

      if (
        (canonicalParsed.protocol !== "http:" && canonicalParsed.protocol !== "https:") ||
        canonicalParsed.username ||
        canonicalParsed.password ||
        !canonicalParsed.hostname
      ) {
        return {
          id: "canonical",
          status: "error",
          message: "La balise canonique doit être une URL http(s) absolue valide.",
          details: { reason: "invalid", rawCanonical: clipUrl(rawLinks.canonicalRawHref) },
        };
      }

      canonicalParsed.hash = "";
      const canonicalHref = canonicalParsed.href;
      const canonicalHost = normalizeHost(canonicalParsed.hostname);
      if (!allowedHosts.has(canonicalHost)) {
        return {
          id: "canonical",
          status: "error",
          message: "La balise canonique pointe hors du domaine du site.",
          details: { reason: "out_of_domain", canonical: clipUrl(canonicalHref) },
        };
      }

      const canonicalOrigin = new URL(canonicalHref).origin;
      if (publicUrl && canonicalOrigin === new URL(finalUrl).origin && canonicalOrigin !== new URL(publicUrl).origin) {
        return {
          id: "canonical",
          status: "warn",
          message: "La balise canonique porte l'adresse de la préversion : vérifiez qu'elle portera celle de production une fois en ligne.",
          details: { reason: "preview_origin", canonical: clipUrl(canonicalHref), expected: clipUrl(publicUrl) },
        };
      }

      if (isOwnUrl(canonicalHref)) {
        return {
          id: "canonical",
          status: "pass",
          message: "Balise canonique présente, valide et auto-référente.",
          details: { canonical: clipUrl(canonicalHref) },
        };
      }

      // Canonique pointant vers une autre URL du site : sonder la cible (200 + non-noindex).
      try {
        const targetFollow = await fetchWithinAllowedHosts(readableUrl(canonicalHref), {
          method: "GET",
          maxBytes: PREFLIGHT_HTML_MAX_BYTES,
        });
        const tStatus = targetFollow.response.status;
        const tFinalHost = hostOfUrl(targetFollow.finalUrl);
        const tLeftDomain =
          targetFollow.leftDomain !== null || (tFinalHost !== null && !allowedHosts.has(tFinalHost));
        if (tLeftDomain || targetFollow.loop || targetFollow.tooManyRedirects) {
          return {
            id: "canonical",
            status: "error",
            message: tLeftDomain
              ? "La cible de la balise canonique redirige hors du domaine du site."
              : "La cible de la balise canonique redirige de manière invalide.",
            details: {
              reason: tLeftDomain ? "target_out_of_domain" : "target_redirect_error",
              canonical: clipUrl(canonicalHref),
              status: tStatus,
              ...(tLeftDomain ? { leftDomain: clipUrl(targetFollow.leftDomain ?? targetFollow.finalUrl) } : {}),
            },
          };
        }
        if (statusVerdict(tStatus) === "unverifiable") {
          return {
            id: "canonical",
            status: "warn",
            message: `La cible de la balise canonique n'a pas pu être vérifiée (HTTP ${tStatus}) : à revérifier.`,
            inconclusive: true,
            details: { reason: "target_unverifiable", canonical: clipUrl(canonicalHref), status: tStatus },
          };
        }
        if (tStatus !== 200) {
          return {
            id: "canonical",
            status: "error",
            message: `La cible de la balise canonique répond HTTP ${tStatus} (200 attendu).`,
            details: { reason: "target_status", canonical: clipUrl(canonicalHref), status: tStatus },
          };
        }
        const tHeaders = lowercaseHeaders(targetFollow.response.headers);
        const tHtml = decodeHtml(targetFollow.response.body, tHeaders["content-type"]);
        const tExtracted = extractHtml({
          html: tHtml,
          pageUrl: targetFollow.finalUrl,
          headers: tHeaders,
          normalize: urlNormalizer,
          inScope: isAllowedUrl,
        });
        if (isNoindexPage(tExtracted.robotsMeta, tHeaders)) {
          return {
            id: "canonical",
            status: "error",
            message: "La cible de la balise canonique interdit l'indexation (noindex).",
            details: { reason: "target_noindex", canonical: clipUrl(canonicalHref) },
          };
        }
        const redirected = targetFollow.chain.length > 0;
        return {
          id: "canonical",
          status: "warn",
          message: redirected
            ? "La canonique pointe vers une autre URL qui redirige (cible finale 200 indexable)."
            : "La canonique pointe vers une autre URL du site (200 indexable) : cette page risque de ne pas être indexée seule.",
          details: {
            reason: redirected ? "target_redirected" : "points_elsewhere",
            canonical: clipUrl(canonicalHref),
            targetStatus: 200,
          },
        };
      } catch (err) {
        const timedOut = globalTimedOut || isTimeoutError(err);
        return {
          id: "canonical",
          status: "warn",
          message: timedOut
            ? "La vérification de la cible canonique a dépassé le délai imparti : à revérifier."
            : `La cible canonique n'a pas pu être vérifiée (${describeFetchError(err)}) : à revérifier.`,
          inconclusive: true,
          details: { reason: timedOut ? "timeout" : "target_unreachable", canonical: clipUrl(canonicalHref) },
        };
      }
    };

    // ───────── 3. Présence dans le sitemap (information, jamais bloquante) ─────────
    const evaluateSitemap = async (): Promise<PreflightCheckResult> => {
      const present = (details: Record<string, unknown>): PreflightCheckResult => ({
        id: "sitemap",
        status: "pass",
        message: "La page est présente dans le sitemap.",
        details,
      });
      const absent = (details: Record<string, unknown>): PreflightCheckResult => ({
        id: "sitemap",
        status: "warn",
        message: "La page ne figure pas dans le sitemap (recommandé, mais pas obligatoire pour être indexée).",
        details,
      });
      const unknown = (details: Record<string, unknown>): PreflightCheckResult => ({
        id: "sitemap",
        status: "warn",
        message: "Le sitemap n'a pas pu être lu en entier : la présence de la page est à revérifier.",
        inconclusive: true,
        details,
      });

      if (opts.sitemapUrls !== undefined) {
        const details = { source: "provided", urlCount: opts.sitemapUrls.length };
        return opts.sitemapUrls.some(isOwnUrl) ? present(details) : absent(details);
      }

      const declared = (await robotsLoading).parsed?.sitemaps ?? [];
      const loaded = await loadSitemaps({
        fetcher: siteFetcher,
        starts: sitemapCandidates(originUrl, declared),
        declared,
        normalize: urlNormalizer,
        inScope: isAllowedUrl,
        maxUrls: PREFLIGHT_MAX_SITEMAP_URLS,
        maxSitemaps: 20,
        maxDepth: 3,
      });
      const timedOut = isAborted();
      if (loaded.truncated || timedOut) truncated = true;

      const found = loaded.sitemaps.filter((s) => s.found);
      // Sans déclaration dans robots.txt, les adresses usuelles sont essayées : leur absence (404, 410) n'est pas une lecture manquée.
      const guessed = new Set(declared.length === 0 ? sitemapCandidates(originUrl, declared) : []);
      const unread = loaded.sitemaps.filter(
        (s) => !s.found && !(guessed.has(s.url) && (s.status === 404 || s.status === 410)),
      );
      const details: Record<string, unknown> = {
        sitemapsFound: found.length,
        sitemapsChecked: loaded.sitemaps.length,
        urlCount: loaded.urls.size,
        ...(loaded.truncated ? { truncated: true } : {}),
        ...(timedOut ? { timedOut: true } : {}),
        ...(unread.length > 0
          ? { errors: unread.slice(0, 5).map((s) => ({ url: clipUrl(s.url), status: s.status, error: s.error ? clip(s.error) : null })) }
          : {}),
      };

      for (const u of loaded.urls) if (isOwnUrl(u)) return present(details);
      if (unread.length > 0 || loaded.truncated || timedOut) return unknown(details);
      if (found.length === 0) return { ...absent(details), message: "Aucun sitemap XML valide n'a été trouvé pour le site." };
      return absent(details);
    };

    type LinkProbe =
      | { verdict: "ok" }
      | { verdict: "broken"; status: number }
      | { verdict: "unverifiable"; status: number | null; reason: string; timedOut?: boolean };

    /** HEAD, puis GET dès que la réponse n'est pas un succès : beaucoup de serveurs et de pare-feu refusent HEAD à tort. */
    const probeLink = async (url: string): Promise<LinkProbe> => {
      const read = (method: "HEAD" | "GET"): Promise<FollowResult | { error: unknown }> =>
        fetchWithinAllowedHosts(url, method === "GET" ? { method, maxBytes: 1 } : { method }).catch((error: unknown) => ({ error }));
      let res = await read("HEAD");
      if ("error" in res ? !isTimeoutError(res.error) : statusVerdict(res.response.status) !== "ok") res = await read("GET");

      if ("error" in res) {
        return {
          verdict: "unverifiable",
          status: null,
          reason: describeFetchError(res.error),
          ...(isTimeoutError(res.error) ? { timedOut: true } : {}),
        };
      }
      const status = res.response.status;
      // Notre robot n'a pas de cookies : une boucle de redirections peut ne concerner que lui.
      if (res.loop || res.tooManyRedirects) return { verdict: "unverifiable", status, reason: "redirections sans fin" };
      const verdict = statusVerdict(status);
      if (verdict === "broken") return { verdict, status };
      return verdict === "ok" ? { verdict } : { verdict, status, reason: `HTTP ${status}` };
    };

    // ───────── 4. Liens internes sortants sans erreur ─────────
    const evaluateInternalLinks = async (): Promise<PreflightCheckResult> => {
      const seenKeys = new Set<string>();
      const internalUrls: string[] = [];
      for (const link of extracted.links) {
        if (!link.isInternal) continue;
        if (isOwnUrl(link.toUrl) || samePage(link.toUrl, finalUrl)) continue;
        if (new URL(link.toUrl).pathname.startsWith("/cdn-cgi/")) continue; // adresses techniques de Cloudflare, pas des pages
        const key = pageUrlKey(link.toUrl);
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        internalUrls.push(link.toUrl);
      }

      // Page coupée à la taille maximale : des liens ont pu être manqués.
      const linksTruncated = internalUrls.length > maxInternalLinks || pageTruncated;
      if (linksTruncated) truncated = true;
      const toProbe = internalUrls.slice(0, maxInternalLinks);

      if (toProbe.length === 0) {
        return {
          id: "internal_links",
          status: "pass",
          message: "Aucun lien interne sortant à vérifier.",
          details: { checked: 0, totalFound: internalUrls.length, truncated: linksTruncated },
        };
      }

      const broken: Array<{ url: string; status: number }> = [];
      const unverified: Array<{ url: string; status: number | null; reason: string }> = [];
      let timedOut = false;

      await runWithConcurrency(toProbe, concurrency, async (linkUrl) => {
        const result = await probeLink(readableUrl(linkUrl));
        if (result.verdict === "broken") broken.push({ url: clipUrl(linkUrl), status: result.status });
        else if (result.verdict === "unverifiable") {
          if (result.timedOut) timedOut = true;
          unverified.push({ url: clipUrl(linkUrl), status: result.status, reason: result.reason });
        }
      });

      if (timedOut) truncated = true;
      const checked = toProbe.length - unverified.length;
      const details = {
        checked,
        totalFound: internalUrls.length,
        truncated: linksTruncated || timedOut,
        ...(broken.length > 0 ? { broken } : {}),
        ...(unverified.length > 0
          ? { unverifiedCount: unverified.length, unverified: unverified.slice(0, MAX_DETAIL_CODES) }
          : {}),
        ...(timedOut ? { timedOut: true } : {}),
      };

      if (broken.length > 0) {
        return {
          id: "internal_links",
          status: "error",
          message: `${broken.length} lien(s) interne(s) cassé(s) sur ${checked} vérifié(s).`,
          details,
        };
      }
      if (unverified.length > 0) {
        return {
          id: "internal_links",
          status: "warn",
          message: `${unverified.length} lien(s) interne(s) non vérifiable(s) (délai dépassé ou accès refusé) sur ${toProbe.length} : à revérifier.`,
          inconclusive: true,
          details,
        };
      }
      return {
        id: "internal_links",
        status: "pass",
        message:
          internalUrls.length > maxInternalLinks
            ? `${checked} liens internes vérifiés sans erreur (plafonné à ${maxInternalLinks} sur ${internalUrls.length}).`
            : `${checked} lien(s) interne(s) vérifié(s) sans erreur.`,
        details,
      };
    };

    // ───────── 5. Balises hreflang sans erreur ─────────
    const evaluateHreflang = async (): Promise<PreflightCheckResult> => {
      const entries = rawLinks.hreflangEntries;
      if (entries.length === 0) {
        return {
          id: "hreflang",
          status: "skipped",
          message: "Aucune balise hreflang déclarée sur la page.",
        };
      }

      const invalidCodes: string[] = [];
      const duplicateCodesSet = new Set<string>();
      const seenCodes = new Set<string>();
      const invalidUrls: string[] = [];
      const targetKeySet = new Set<string>();
      const probeTargets: string[] = [];

      for (const entry of entries) {
        const normalizedCode = entry.lang.trim().toLowerCase();
        if (!isValidHreflangCode(entry.lang)) {
          if (invalidCodes.length < MAX_DETAIL_CODES) invalidCodes.push(clip(entry.lang, 60));
        }
        if (seenCodes.has(normalizedCode)) {
          duplicateCodesSet.add(clip(normalizedCode, 60));
        } else {
          seenCodes.add(normalizedCode);
        }

        const resolved = entry.rawHref ? urlNormalizer(entry.rawHref, finalUrl) : null;
        if (!resolved) {
          if (invalidUrls.length < MAX_DETAIL_CODES) invalidUrls.push(clipUrl(entry.rawHref || "(vide)"));
          continue;
        }
        if (isOwnUrl(resolved) || samePage(resolved, finalUrl)) continue;
        const key = pageUrlKey(resolved);
        if (!targetKeySet.has(key)) {
          targetKeySet.add(key);
          probeTargets.push(resolved);
        }
      }

      const hreflangTruncated = probeTargets.length > maxHreflangTargets || pageTruncated;
      if (hreflangTruncated) truncated = true;
      const toProbe = probeTargets.slice(0, maxHreflangTargets);

      const targetErrors: Array<{ url: string; status: number | null; error?: string }> = [];
      const targetNoindex: string[] = [];
      const missingReturn: string[] = [];
      const unverified: Array<{ url: string; status: number | null; reason: string }> = [];
      let probed = 0;
      let hitTimeout = false;

      await runWithConcurrency(toProbe, concurrency, async (hrefUrl) => {
        try {
          const res = await fetchHreflangTarget(readableUrl(hrefUrl));
          probed++;
          if (res.leftDomain || res.loop || res.tooManyRedirects) {
            targetErrors.push({
              url: clipUrl(hrefUrl),
              status: res.response.status,
              error: res.loop ? "Boucle de redirections" : res.tooManyRedirects ? "Trop de redirections" : "Redirection hors domaine",
            });
            return;
          }
          if (statusVerdict(res.response.status) === "unverifiable") {
            unverified.push({ url: clipUrl(hrefUrl), status: res.response.status, reason: `HTTP ${res.response.status}` });
            return;
          }
          if (res.response.status !== 200) {
            targetErrors.push({ url: clipUrl(hrefUrl), status: res.response.status });
            return;
          }
          const tHeaders = lowercaseHeaders(res.response.headers);
          const tHtml = decodeHtml(res.response.body, tHeaders["content-type"]);
          const tExtracted = extractHtml({
            html: tHtml,
            pageUrl: res.finalUrl,
            headers: tHeaders,
            normalize: urlNormalizer,
            inScope: isAllowedUrl,
          });
          if (isNoindexPage(tExtracted.robotsMeta, tHeaders)) {
            targetNoindex.push(clipUrl(hrefUrl));
          }
          const hasReturn = tExtracted.hreflang.some((back) => isOwnUrl(back.url) || samePage(back.url, finalUrl));
          if (!hasReturn && res.response.truncated) {
            unverified.push({ url: clipUrl(hrefUrl), status: 200, reason: "page trop lourde, lue en partie" });
          } else if (!hasReturn) {
            missingReturn.push(clipUrl(hrefUrl));
          }
        } catch (err) {
          if (isTimeoutError(err)) hitTimeout = true;
          unverified.push({ url: clipUrl(hrefUrl), status: null, reason: describeFetchError(err) });
        }
      });

      const duplicateCodes = [...duplicateCodesSet].slice(0, MAX_DETAIL_CODES);
      const problems: string[] = [];
      if (invalidCodes.length > 0) problems.push(`${invalidCodes.length} code(s) invalide(s)`);
      if (duplicateCodes.length > 0) problems.push(`${duplicateCodes.length} doublon(s) de langue`);
      if (invalidUrls.length > 0) problems.push(`${invalidUrls.length} URL(s) invalide(s)`);
      if (targetErrors.length > 0) problems.push(`${targetErrors.length} cible(s) en erreur`);
      if (targetNoindex.length > 0) problems.push(`${targetNoindex.length} cible(s) en noindex`);
      if (missingReturn.length > 0) problems.push(`${missingReturn.length} lien(s) retour manquant(s)`);

      const details: Record<string, unknown> = {
        totalEntries: entries.length,
        probedTargets: probed,
        truncated: hreflangTruncated || hitTimeout,
        ...(invalidCodes.length > 0 ? { invalidCodes } : {}),
        ...(duplicateCodes.length > 0 ? { duplicateCodes } : {}),
        ...(invalidUrls.length > 0 ? { invalidUrls } : {}),
        ...(targetErrors.length > 0 ? { targetErrors } : {}),
        ...(targetNoindex.length > 0 ? { targetNoindex } : {}),
        ...(missingReturn.length > 0 ? { missingReturn } : {}),
        ...(unverified.length > 0 ? { unverified } : {}),
        ...(hitTimeout ? { timedOut: true } : {}),
      };

      if (hitTimeout) truncated = true;
      if (problems.length > 0) {
        return {
          id: "hreflang",
          status: "error",
          message: `Erreurs hreflang détectées : ${problems.join(", ")}.`,
          details,
        };
      }
      if (unverified.length > 0) {
        return {
          id: "hreflang",
          status: "warn",
          message: `${unverified.length} cible(s) hreflang non vérifiable(s) sur ${toProbe.length} : à revérifier.`,
          inconclusive: true,
          details,
        };
      }

      return {
        id: "hreflang",
        status: "pass",
        message: hreflangTruncated
          ? `${probed} cible(s) hreflang vérifiée(s) sans erreur (plafonné à ${maxHreflangTargets}).`
          : `${entries.length} balise(s) hreflang valide(s) avec liens retour confirmés.`,
        details,
      };
    };

    // Exécution parallèle des contrôles restants : ils partagent le délai global et la file de requêtes.
    const [robotsCheck, canonicalCheck, sitemapCheck, internalLinksCheck, hreflangCheck] = await Promise.all([
      evaluateRobotsTxt(),
      evaluateCanonical(),
      evaluateSitemap(),
      evaluateInternalLinks(),
      evaluateHreflang(),
    ]);

    return buildReport(
      normalizedTargetUrl,
      checkedAt,
      httpStatus,
      [
        httpCheck,
        noindexMetaCheck,
        noindexHeaderCheck,
        robotsCheck,
        canonicalCheck,
        sitemapCheck,
        internalLinksCheck,
        hreflangCheck,
      ],
      { truncated: truncated || globalTimedOut, publicUrl },
    );
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onExternalAbort);
  }
}
