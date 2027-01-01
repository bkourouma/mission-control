/**
 * Moteur Preflight technique unifié pour les pages web / prévisualisations de PR avant mise en ligne.
 *
 * Réutilise les briques durcies de l'audit :
 *  - `createGuardedFetcher` (anti-SSRF, DNS pinned, ports 80/443, corps et délais bornés) ;
 *  - `decodeHtml` / `extractHtml` (extraction HTML en flux via htmlparser2) ;
 *  - `loadRobots` / `loadSitemaps` / `sitemapCandidates` ;
 *  - `sameUrl`, `isValidHreflangCode`, `hasRobotsDirective`.
 *
 * Tout contenu externe (HTML, en-têtes, URLs) est traité strictement comme de la donnée, borné en taille et en temps.
 * Aucune écriture DB, aucun appel WordPress, aucun appel DataForSEO.
 */
import { Parser } from "htmlparser2";
import { normalizeHost } from "@/lib/search";
import { hasRobotsDirective } from "@/lib/seo/audit/checks-logic-helpers";
import { isValidHreflangCode } from "@/lib/seo/audit/checks-logic-pages-b";
import { sameUrl } from "@/lib/seo/audit/checks-logic-pages-c";
import { decodeHtml, extractHtml } from "@/lib/seo/audit/crawl-html";
import type { FetchRequest, FetchResponse, FollowResult, GuardedFetcher } from "@/lib/seo/audit/crawl-types";
import { createUrlNormalizer } from "@/lib/seo/audit/crawl-url";
import { createGuardedFetcher, FetchGuardError, isBlockedAddress } from "@/lib/seo/audit/fetch-guard";
import { describeFetchError, loadRobots } from "@/lib/seo/audit/robots";
import { loadSitemaps, sitemapCandidates } from "@/lib/seo/audit/sitemap";
import { domainAliasesFor } from "@/lib/seo/superviseur/blog/site-profiles";
import type {
  PreflightCheckId,
  PreflightCheckResult,
  PreflightReport,
  PreflightSite,
  PreflightSummary,
} from "./types";

// ───────────── Constantes ─────────────

export const PREFLIGHT_TIMEOUT_MS = 20_000;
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
const HEADER_DIRECTIVES_WITH_VALUE = new Set([
  "unavailable_after",
  "max-snippet",
  "max-image-preview",
  "max-video-preview",
]);

// ───────────── Options ─────────────

export interface PreflightOptions {
  /** Récupérateur injectable (tests unitaires déterministes ou preview locale PR). */
  fetcher?: GuardedFetcher;
  /** URLs du sitemap injectables (court-circuite le téléchargement du sitemap). */
  sitemapUrls?: readonly string[];
  /** Si vrai, l'absence de la page dans le sitemap produit un « warn » au lieu d'un « error ». Défaut : false. */
  allowNewPageNotYetInSitemap?: boolean;
  /** Alias de domaines supplémentaires autorisés (en plus du domaine du site et de ses alias officiels). */
  domainAliases?: readonly string[];
  /** Autorise un port non standard sur l'URL cible (réservé aux previews locales avec fetcher injecté). Défaut : false. */
  allowNonStandardPort?: boolean;
  /** Autorise une adresse IP locale/privée sur l'URL cible (réservé aux previews locales avec fetcher injecté). Défaut : false. */
  allowPrivateAddress?: boolean;
  /** Timeout global en ms (défaut : 20 000 ms). */
  timeoutMs?: number;
  /** Plafond de liens internes sondés (défaut : 50). */
  maxInternalLinks?: number;
  /** Concurrence maximale des sondes (défaut : 3). */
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

/** Vérifie si l'en-tête HTTP X-Robots-Tag contient une directive noindex/none applicable à Googlebot ou globale. */
export function hasXRobotsNoindex(rawHeader: string | null | undefined): boolean {
  if (!rawHeader) return false;
  const value = rawHeader.trim().toLowerCase();
  if (!value) return false;
  let applies = true;
  for (const part of value.split(",")) {
    let directive = part.trim();
    const m = /^([a-z0-9_-]+)\s*:\s*(.*)$/.exec(directive);
    if (m && !HEADER_DIRECTIVES_WITH_VALUE.has(m[1])) {
      applies = m[1] === "googlebot" || m[1] === "mission-control-audit" || m[1] === "missioncontrolaudit";
      directive = m[2].trim();
    }
    if (applies && directive) {
      if (hasRobotsDirective(directive, "noindex") || hasRobotsDirective(directive, "none")) return true;
    }
  }
  return false;
}

/** Vérifie si la meta robots/googlebot contient noindex ou none. */
function hasMetaNoindex(robotsMeta: string | null | undefined): boolean {
  return hasRobotsDirective(robotsMeta, "noindex") || hasRobotsDirective(robotsMeta, "none");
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

function canonicalUrlKey(raw: string): string {
  const trimmed = raw.trim();
  try {
    const u = new URL(trimmed);
    u.hash = "";
    const path = u.pathname.replace(/\/+$/, "");
    return `${u.protocol.toLowerCase()}//${u.host.toLowerCase()}${path}${u.search}`;
  } catch {
    return trimmed.replace(/#.*$/, "").replace(/\/+$/, "");
  }
}

function isTimeoutError(err: unknown): boolean {
  if (err instanceof FetchGuardError && err.code === "TIMEOUT") return true;
  if (err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError")) return true;
  const code = typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  return code === "TIMEOUT" || code === "ABORT_ERR";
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
  truncated: boolean,
): PreflightReport {
  const summary = summarizeChecks(checks);
  return {
    url,
    checkedAt,
    passed: summary.errors === 0,
    httpStatus,
    checks,
    summary,
    ...(truncated ? { truncated: true } : {}),
  };
}

function skippedCheck(id: PreflightCheckId, reason: string): PreflightCheckResult {
  return { id, status: "skipped", message: reason };
}

// ───────────── Moteur Preflight ─────────────

/**
 * Exécute les 5 contrôles techniques unifiés (7 points de contrôle) sur `targetUrl` :
 *  1. HTTP 200 sans erreur réseau ni redirection hors domaine (`http_status`) ;
 *  2. Indexabilité complète (`noindex_meta`, `noindex_header`, `canonical`) ;
 *  3. Présence dans le sitemap (`sitemap`) ;
 *  4. Liens internes sortants sans erreur (`internal_links`, max 50, concurrence 3, HEAD -> fallback GET sur 405/501) ;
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
  const maxInternalLinks = Math.max(0, opts.maxInternalLinks ?? PREFLIGHT_MAX_INTERNAL_LINKS);
  const concurrency = Math.max(1, opts.concurrency ?? PREFLIGHT_CONCURRENCY);
  const maxHreflangTargets = Math.max(0, opts.maxHreflangTargets ?? PREFLIGHT_MAX_HREFLANG_TARGETS);

  const validation = validatePreflightTargetUrl(site, targetUrl, {
    domainAliases: opts.domainAliases,
    allowNonStandardPort: opts.allowNonStandardPort,
    allowPrivateAddress: opts.allowPrivateAddress,
  });

  if (!validation.ok) {
    const skipMsg = "Contrôle ignoré car l'URL cible est invalide ou hors domaine.";
    return buildReport(
      clipUrl(targetUrl),
      checkedAt,
      null,
      [
        { id: "http_status", status: "error", message: validation.reason },
        skippedCheck("noindex_meta", skipMsg),
        skippedCheck("noindex_header", skipMsg),
        skippedCheck("canonical", skipMsg),
        skippedCheck("sitemap", skipMsg),
        skippedCheck("internal_links", skipMsg),
        skippedCheck("hreflang", skipMsg),
      ],
      false,
    );
  }

  const { url: normalizedTargetUrl, allowedHosts } = validation;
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
  const isAborted = (): boolean => controller.signal.aborted || Date.now() >= deadline;

  // Cache de fetchers gardés par hôte (uniquement si aucun fetcher n'est injecté).
  const guardedByHost = new Map<string, GuardedFetcher>();
  const getDefaultFetcherForHost = (host: string): GuardedFetcher => {
    const existing = guardedByHost.get(host);
    if (existing) return existing;
    const created = createGuardedFetcher({
      domain: host,
      userAgent: PREFLIGHT_USER_AGENT,
      defaultTimeoutMs: Math.min(10_000, timeoutMs),
      totalTimeoutMs: timeoutMs,
      defaultMaxBytes: PREFLIGHT_HTML_MAX_BYTES,
    });
    guardedByHost.set(host, created);
    return created;
  };

  const wrapWithDeadline = (base: GuardedFetcher): GuardedFetcher => ({
    fetchOnce(req: FetchRequest): Promise<FetchResponse> {
      if (isAborted()) return Promise.reject(new FetchGuardError("TIMEOUT", timeoutMessage));
      const budget = remainingMs();
      return raceWithAbort(
        base.fetchOnce({ ...req, timeoutMs: req.timeoutMs ? Math.min(req.timeoutMs, budget) : budget }),
        controller.signal,
        timeoutMessage,
      );
    },
    fetchFollow(req: FetchRequest, followOpts?: { maxHops?: number }): Promise<FollowResult> {
      if (isAborted()) return Promise.reject(new FetchGuardError("TIMEOUT", timeoutMessage));
      const budget = remainingMs();
      return raceWithAbort(
        base.fetchFollow({ ...req, timeoutMs: req.timeoutMs ? Math.min(req.timeoutMs, budget) : budget }, followOpts),
        controller.signal,
        timeoutMessage,
      );
    },
    assertAllowed(url: string): Promise<void> {
      return raceWithAbort(base.assertAllowed(url), controller.signal, timeoutMessage);
    },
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
    let mainFollow: FollowResult;
    try {
      mainFollow = await fetchWithinAllowedHosts(normalizedTargetUrl, {
        method: "GET",
        maxBytes: PREFLIGHT_HTML_MAX_BYTES,
      });
    } catch (err) {
      const timedOut = globalTimedOut || isTimeoutError(err);
      const message = timedOut
        ? `La page n'a pas répondu dans le délai imparti (${Math.round(timeoutMs / 1000)} s).`
        : `Impossible de récupérer la page (${describeFetchError(err)}).`;
      const skipMsg = timedOut
        ? "Contrôle ignoré suite au dépassement du délai global."
        : "Contrôle ignoré car la page n'a pas pu être récupérée.";
      return buildReport(
        normalizedTargetUrl,
        checkedAt,
        null,
        [
          {
            id: "http_status",
            status: "error",
            message,
            details: { timedOut, reason: err instanceof FetchGuardError ? err.code : "NETWORK" },
          },
          skippedCheck("noindex_meta", skipMsg),
          skippedCheck("noindex_header", skipMsg),
          skippedCheck("canonical", skipMsg),
          skippedCheck("sitemap", skipMsg),
          skippedCheck("internal_links", skipMsg),
          skippedCheck("hreflang", skipMsg),
        ],
        false,
      );
    }

    const httpStatus = mainFollow.response.status;
    const finalUrl = mainFollow.finalUrl;
    const mainHeaders = lowercaseHeaders(mainFollow.response.headers);
    if (mainFollow.response.truncated) truncated = true;

    const finalHost = hostOfUrl(finalUrl);
    const redirectedOutOfDomain =
      mainFollow.leftDomain !== null || (finalHost !== null && !allowedHosts.has(finalHost));

    if (redirectedOutOfDomain) {
      const skipMsg = "Contrôle ignoré car la page redirige hors du domaine du site.";
      return buildReport(
        normalizedTargetUrl,
        checkedAt,
        httpStatus,
        [
          {
            id: "http_status",
            status: "error",
            message: "La page redirige hors du domaine du site.",
            details: {
              status: httpStatus,
              leftDomain: clipUrl(mainFollow.leftDomain ?? finalUrl),
              redirects: mainFollow.chain.length,
            },
          },
          skippedCheck("noindex_meta", skipMsg),
          skippedCheck("noindex_header", skipMsg),
          skippedCheck("canonical", skipMsg),
          skippedCheck("sitemap", skipMsg),
          skippedCheck("internal_links", skipMsg),
          skippedCheck("hreflang", skipMsg),
        ],
        truncated,
      );
    }

    if (mainFollow.loop || mainFollow.tooManyRedirects) {
      const skipMsg = "Contrôle ignoré suite à une erreur de redirection.";
      return buildReport(
        normalizedTargetUrl,
        checkedAt,
        httpStatus,
        [
          {
            id: "http_status",
            status: "error",
            message: mainFollow.loop ? "Boucle de redirections détectée." : "Trop de redirections successives.",
            details: { status: httpStatus, redirects: mainFollow.chain.length },
          },
          skippedCheck("noindex_meta", skipMsg),
          skippedCheck("noindex_header", skipMsg),
          skippedCheck("canonical", skipMsg),
          skippedCheck("sitemap", skipMsg),
          skippedCheck("internal_links", skipMsg),
          skippedCheck("hreflang", skipMsg),
        ],
        truncated,
      );
    }

    if (httpStatus !== 200) {
      const skipMsg = `Contrôle ignoré car la page répond HTTP ${httpStatus}.`;
      return buildReport(
        normalizedTargetUrl,
        checkedAt,
        httpStatus,
        [
          {
            id: "http_status",
            status: "error",
            message: `La page répond avec le code HTTP ${httpStatus} (200 attendu).`,
            details: { status: httpStatus, finalUrl: clipUrl(finalUrl), redirects: mainFollow.chain.length },
          },
          skippedCheck("noindex_meta", skipMsg),
          skippedCheck("noindex_header", skipMsg),
          skippedCheck("canonical", skipMsg),
          skippedCheck("sitemap", skipMsg),
          skippedCheck("internal_links", skipMsg),
          skippedCheck("hreflang", skipMsg),
        ],
        truncated,
      );
    }

    if (!looksLikeHtmlResponse(mainHeaders, mainFollow.response.body)) {
      const skipMsg = "Contrôle ignoré car la réponse n'est pas un document HTML.";
      return buildReport(
        normalizedTargetUrl,
        checkedAt,
        httpStatus,
        [
          {
            id: "http_status",
            status: "error",
            message: "La page répond HTTP 200 mais le contenu n'est pas un document HTML.",
            details: { status: httpStatus, contentType: clip(mainHeaders["content-type"], 100) },
          },
          skippedCheck("noindex_meta", skipMsg),
          skippedCheck("noindex_header", skipMsg),
          skippedCheck("canonical", skipMsg),
          skippedCheck("sitemap", skipMsg),
          skippedCheck("internal_links", skipMsg),
          skippedCheck("hreflang", skipMsg),
        ],
        truncated,
      );
    }

    const httpCheck: PreflightCheckResult = {
      id: "http_status",
      status: "pass",
      message:
        mainFollow.chain.length > 0
          ? "La page répond HTTP 200 après redirection interne."
          : "La page répond HTTP 200.",
      details: { status: 200, finalUrl: clipUrl(finalUrl), redirects: mainFollow.chain.length },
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

    // ───────── 2a. Indexabilité : meta robots / googlebot ─────────
    const metaBlocked = hasMetaNoindex(extracted.robotsMeta);
    const noindexMetaCheck: PreflightCheckResult = metaBlocked
      ? {
          id: "noindex_meta",
          status: "error",
          message: "La balise meta robots/googlebot interdit l'indexation (noindex ou none).",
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
    const headerBlocked = hasXRobotsNoindex(xRobotsRaw);
    const noindexHeaderCheck: PreflightCheckResult = headerBlocked
      ? {
          id: "noindex_header",
          status: "error",
          message: "L'en-tête HTTP X-Robots-Tag interdit l'indexation (noindex ou none).",
          details: { xRobotsTag: clip(xRobotsRaw) },
        }
      : {
          id: "noindex_header",
          status: "pass",
          message: "Aucune directive noindex dans l'en-tête HTTP X-Robots-Tag.",
          ...(xRobotsRaw ? { details: { xRobotsTag: clip(xRobotsRaw) } } : {}),
        };

    // ───────── 2c. Indexabilité : balise canonique ─────────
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

      if (sameUrl(canonicalHref, normalizedTargetUrl) || sameUrl(canonicalHref, finalUrl)) {
        return {
          id: "canonical",
          status: "pass",
          message: "Balise canonique présente, valide et auto-référente.",
          details: { canonical: clipUrl(canonicalHref) },
        };
      }

      // Canonique pointant vers une autre URL du site : sonder la cible (200 + non-noindex).
      try {
        const targetFollow = await fetchWithinAllowedHosts(canonicalHref, {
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
        if (hasMetaNoindex(tExtracted.robotsMeta) || hasXRobotsNoindex(tHeaders["x-robots-tag"])) {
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
          status: "error",
          message: timedOut
            ? "La vérification de la cible canonique a dépassé le délai imparti."
            : `Impossible de vérifier la cible canonique (${describeFetchError(err)}).`,
          details: { reason: timedOut ? "timeout" : "target_unreachable", canonical: clipUrl(canonicalHref) },
        };
      }
    };

    // ───────── 3. Présence dans le sitemap ─────────
    const evaluateSitemap = async (): Promise<PreflightCheckResult> => {
      const missingStatus = opts.allowNewPageNotYetInSitemap ? "warn" : "error";

      if (opts.sitemapUrls !== undefined) {
        const found = opts.sitemapUrls.some(
          (entry) => sameUrl(entry, normalizedTargetUrl) || sameUrl(entry, finalUrl),
        );
        return found
          ? {
              id: "sitemap",
              status: "pass",
              message: "La page est présente dans le sitemap.",
              details: { source: "provided", urlCount: opts.sitemapUrls.length },
            }
          : {
              id: "sitemap",
              status: missingStatus,
              message: "La page ne figure pas dans le sitemap.",
              details: { source: "provided", urlCount: opts.sitemapUrls.length },
            };
      }

      if (isAborted()) {
        truncated = true;
        return {
          id: "sitemap",
          status: "error",
          message: "La vérification du sitemap a dépassé le délai global.",
          details: { timedOut: true },
        };
      }

      const originUrl = new URL("/", finalUrl).href;
      const sitemapFetcher: GuardedFetcher = opts.fetcher
        ? wrapWithDeadline(opts.fetcher)
        : {
            fetchOnce(req: FetchRequest): Promise<FetchResponse> {
              const h = hostOfUrl(req.url);
              if (!h || !allowedHosts.has(h)) {
                return Promise.reject(new FetchGuardError("OUT_OF_SCOPE", "Adresse hors du domaine du site."));
              }
              return wrapWithDeadline(getDefaultFetcherForHost(h)).fetchOnce(req);
            },
            fetchFollow(req: FetchRequest, followOpts?: { maxHops?: number }): Promise<FollowResult> {
              const { url, ...rest } = req;
              return fetchWithinAllowedHosts(url, rest, followOpts?.maxHops ?? PREFLIGHT_MAX_REDIRECTS);
            },
            assertAllowed(url: string): Promise<void> {
              const h = hostOfUrl(url);
              if (!h || !allowedHosts.has(h)) {
                return Promise.reject(new FetchGuardError("OUT_OF_SCOPE", "Adresse hors du domaine du site."));
              }
              return wrapWithDeadline(getDefaultFetcherForHost(h)).assertAllowed(url);
            },
          };

      try {
        const robots = await loadRobots(sitemapFetcher, originUrl);
        if (isAborted()) {
          truncated = true;
          return {
            id: "sitemap",
            status: "error",
            message: "La vérification du sitemap a dépassé le délai global.",
            details: { timedOut: true },
          };
        }
        const declared = robots.parsed?.sitemaps ?? [];
        const starts = sitemapCandidates(originUrl, declared);
        const loaded = await loadSitemaps({
          fetcher: sitemapFetcher,
          starts,
          declared,
          normalize: urlNormalizer,
          inScope: isAllowedUrl,
          maxUrls: PREFLIGHT_MAX_SITEMAP_URLS,
          maxSitemaps: 20,
          maxDepth: 3,
        });
        if (loaded.truncated) truncated = true;

        const foundSitemaps = loaded.sitemaps.filter((s) => s.found);
        if (foundSitemaps.length === 0) {
          if (globalTimedOut || isAborted()) {
            truncated = true;
            return {
              id: "sitemap",
              status: "error",
              message: "La vérification du sitemap a dépassé le délai global.",
              details: { timedOut: true },
            };
          }
          return {
            id: "sitemap",
            status: missingStatus,
            message: "Aucun sitemap XML valide n'a été trouvé pour le site.",
            details: {
              sitemapsChecked: loaded.sitemaps.length,
              errors: loaded.sitemaps.slice(0, 5).map((s) => ({
                url: clipUrl(s.url),
                status: s.status,
                error: s.error ? clip(s.error) : null,
              })),
            },
          };
        }

        let present = false;
        for (const u of loaded.urls) {
          if (sameUrl(u, normalizedTargetUrl) || sameUrl(u, finalUrl)) {
            present = true;
            break;
          }
        }
        if (!present && (globalTimedOut || isAborted())) {
          truncated = true;
          return {
            id: "sitemap",
            status: "error",
            message: "La vérification du sitemap a dépassé le délai global.",
            details: {
              timedOut: true,
              sitemapsFound: foundSitemaps.length,
              urlCount: loaded.urls.size,
              truncated: true,
            },
          };
        }
        return present
          ? {
              id: "sitemap",
              status: "pass",
              message: "La page est présente dans le sitemap.",
              details: { sitemapsFound: foundSitemaps.length, urlCount: loaded.urls.size },
            }
          : {
              id: "sitemap",
              status: missingStatus,
              message: "La page ne figure pas dans le sitemap.",
              details: {
                sitemapsFound: foundSitemaps.length,
                urlCount: loaded.urls.size,
                ...(loaded.truncated ? { truncated: true } : {}),
              },
            };
      } catch (err) {
        const timedOut = globalTimedOut || isTimeoutError(err);
        if (timedOut) truncated = true;
        return {
          id: "sitemap",
          status: "error",
          message: timedOut
            ? "La vérification du sitemap a dépassé le délai global."
            : `Impossible de lire le sitemap (${describeFetchError(err)}).`,
          details: { timedOut },
        };
      }
    };

    // ───────── 4. Liens internes sortants sans erreur ─────────
    const evaluateInternalLinks = async (): Promise<PreflightCheckResult> => {
      const seenKeys = new Set<string>();
      const internalUrls: string[] = [];
      for (const link of extracted.links) {
        if (!link.isInternal) continue;
        if (sameUrl(link.toUrl, normalizedTargetUrl) || sameUrl(link.toUrl, finalUrl)) continue;
        const key = canonicalUrlKey(link.toUrl);
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        internalUrls.push(link.toUrl);
      }

      const linksTruncated = internalUrls.length > maxInternalLinks;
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

      const broken: Array<{ url: string; status: number | null; error?: string }> = [];
      let checked = 0;
      let hitTimeout = false;

      await runWithConcurrency(toProbe, concurrency, async (linkUrl) => {
        if (isAborted()) {
          hitTimeout = true;
          return;
        }
        try {
          let res = await fetchWithinAllowedHosts(linkUrl, { method: "HEAD" });
          if (res.response.status === 405 || res.response.status === 501) {
            if (isAborted()) {
              hitTimeout = true;
              return;
            }
            res = await fetchWithinAllowedHosts(linkUrl, { method: "GET", maxBytes: 1 });
          }
          checked++;
          if (res.loop) {
            broken.push({ url: clipUrl(linkUrl), status: res.response.status, error: "Boucle de redirections" });
          } else if (res.tooManyRedirects) {
            broken.push({ url: clipUrl(linkUrl), status: res.response.status, error: "Trop de redirections" });
          } else if (res.response.status === 0 || res.response.status >= 400) {
            broken.push({ url: clipUrl(linkUrl), status: res.response.status });
          }
        } catch (err) {
          if (globalTimedOut || isTimeoutError(err)) {
            hitTimeout = true;
            return;
          }
          checked++;
          broken.push({ url: clipUrl(linkUrl), status: null, error: describeFetchError(err) });
        }
      });

      if (hitTimeout) truncated = true;

      if (broken.length > 0) {
        return {
          id: "internal_links",
          status: "error",
          message: `${broken.length} lien(s) interne(s) cassé(s) sur ${checked} vérifié(s).`,
          details: {
            checked,
            totalFound: internalUrls.length,
            truncated: linksTruncated || hitTimeout,
            broken,
          },
        };
      }

      if (hitTimeout) {
        return {
          id: "internal_links",
          status: "error",
          message: `La vérification des liens internes a dépassé le délai global (${checked}/${toProbe.length} vérifiés).`,
          details: { checked, totalFound: internalUrls.length, truncated: true, timedOut: true },
        };
      }

      return {
        id: "internal_links",
        status: "pass",
        message: linksTruncated
          ? `${checked} liens internes vérifiés sans erreur (plafonné à ${maxInternalLinks} sur ${internalUrls.length}).`
          : `${checked} lien(s) interne(s) vérifié(s) sans erreur.`,
        details: { checked, totalFound: internalUrls.length, truncated: linksTruncated },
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
        if (sameUrl(resolved, normalizedTargetUrl) || sameUrl(resolved, finalUrl)) continue;
        const key = canonicalUrlKey(resolved);
        if (!targetKeySet.has(key)) {
          targetKeySet.add(key);
          probeTargets.push(resolved);
        }
      }

      const hreflangTruncated = probeTargets.length > maxHreflangTargets;
      if (hreflangTruncated) truncated = true;
      const toProbe = probeTargets.slice(0, maxHreflangTargets);

      const targetErrors: Array<{ url: string; status: number | null; error?: string }> = [];
      const targetNoindex: string[] = [];
      const missingReturn: string[] = [];
      let probed = 0;
      let hitTimeout = false;

      await runWithConcurrency(toProbe, concurrency, async (hrefUrl) => {
        if (isAborted()) {
          hitTimeout = true;
          return;
        }
        try {
          const res = await fetchHreflangTarget(hrefUrl);
          probed++;
          if (res.leftDomain || res.loop || res.tooManyRedirects) {
            targetErrors.push({
              url: clipUrl(hrefUrl),
              status: res.response.status,
              error: res.loop ? "Boucle de redirections" : res.tooManyRedirects ? "Trop de redirections" : "Redirection hors domaine",
            });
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
          if (hasMetaNoindex(tExtracted.robotsMeta) || hasXRobotsNoindex(tHeaders["x-robots-tag"])) {
            targetNoindex.push(clipUrl(hrefUrl));
          }
          const hasReturn = tExtracted.hreflang.some(
            (back) => sameUrl(back.url, normalizedTargetUrl) || sameUrl(back.url, finalUrl),
          );
          if (!hasReturn) {
            missingReturn.push(clipUrl(hrefUrl));
          }
        } catch (err) {
          if (globalTimedOut || isTimeoutError(err)) {
            hitTimeout = true;
            return;
          }
          probed++;
          targetErrors.push({ url: clipUrl(hrefUrl), status: null, error: describeFetchError(err) });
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
      if (hitTimeout) problems.push("délai global dépassé");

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
        ...(hitTimeout ? { timedOut: true } : {}),
      };

      if (problems.length > 0) {
        if (hitTimeout) truncated = true;
        return {
          id: "hreflang",
          status: "error",
          message: `Erreurs hreflang détectées : ${problems.join(", ")}.`,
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

    // Exécution parallèle bornée des 4 contrôles dépendant du HTML/site (partagent le budget temps global).
    const [canonicalCheck, sitemapCheck, internalLinksCheck, hreflangCheck] = await Promise.all([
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
        canonicalCheck,
        sitemapCheck,
        internalLinksCheck,
        hreflangCheck,
      ],
      truncated,
    );
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onExternalAbort);
  }
}
