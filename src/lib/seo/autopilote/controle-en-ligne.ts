/**
 * Contrôle du site EN LIGNE après un déploiement : instantané des pages avant la fusion (référence) puis après la mise en ligne,
 * comparaison, et étape `post-deploy` du cycle. Les requêtes ne sortent jamais du domaine du site : redirections suivies à la main et
 * revérifiées à chaque saut, hôtes locaux ou privés refusés (sauf pour les tests), délai et taille bornés, aucun cookie ni secret.
 */
import { prisma } from "@/lib/db";
import { maskSecrets } from "../superviseur/masque";
import { TransitionRefusee } from "../superviseur/statuts";
import { moveRecommendation, StatutModifieEntreTemps } from "../superviseur/store";
import { findSiteRepo } from "./depot-site";
import { getRecState, patchRecState, setAttention } from "./etat-reco";
import { hasAutopilotMergeIntent } from "./garde-etat";
import { recordEvent } from "./journal";
import { neutralOutcome } from "./neutre";
import { loadEffectivePolicy } from "./politique";
import type { AutopilotStepDeps } from "./ports";
import {
  DEPLOY_NO_WORKFLOW_GRACE_MINUTES,
  type PageSnapshot,
  type PostDeployFinding,
  type PostDeployResult,
  type SiteBaselineSnapshot,
  type StepContext,
  type StepOutcome,
} from "./types";

// ── Constantes ───────────────────────────────────────────────

const REQUEST_TIMEOUT_MS = 15_000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const MAX_PATHS = 15;
const MAX_SUB_SITEMAPS = 10;
const CONCURRENCY = 3;
const DEFAULT_RETRY_DELAY_MS = 250;
/**
 * Calendrier des contrôles après mise en ligne, en secondes depuis le premier contrôle : au moins TROIS contrôles espacés (environ 5 minutes
 * au total) avant de conclure à une régression qui déclenche un retour arrière ; un contrôle qui réussit entre-temps conclut PASSED.
 * Chaque contrôle est un état du cycle (jamais d'attente dans le cycle). Le 3e est séparé du 2e d'au moins POSTCHECK_MIN_GAP_SECONDS.
 */
export const POSTCHECK_SCHEDULE_SECONDS = [0, 120, 300] as const;
export const POSTCHECK_MIN_GAP_SECONDS = 60;
/** Un plan du sitemap nettement plus petit que la référence (moins de la moitié) est une régression. */
const SITEMAP_SHRINK_RATIO = 0.5;
const RESULT_JSON_BUDGET = 25_000;
const USER_AGENT = "MissionControl-ControleEnLigne/1.0 (+verification apres mise en ligne)";

export interface FetchOptions {
  /** Autorise les hôtes locaux/privés et le protocole http (réservé aux tests). */
  allowLocalSites?: boolean;
  /** Attente avant le nouvel essai (millisecondes). */
  retryDelayMs?: number;
  /** Résolveur DNS injectable (tests) : toutes les adresses d'un nom. Par défaut `dns.lookup` avec `all: true`. */
  resolve?: HostResolver;
}

export type HostResolver = (hostname: string) => Promise<string[]>;

const defaultResolver: HostResolver = async (hostname) => {
  const { lookup } = await import("node:dns/promises");
  return (await lookup(hostname, { all: true })).map((a) => a.address);
};

// ── Sécurité des adresses ────────────────────────────────────

function ipv4Parts(host: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.every((p) => p >= 0 && p <= 255) ? parts : null;
}

/** Huit groupes de 16 bits d'une adresse IPv6 (formes compressées ou avec IPv4 pointée), ou null si elle est invalide. */
function expandIpv6(address: string): number[] | null {
  let normalized: string;
  try {
    normalized = new URL(`http://[${address}]/`).hostname.replace(/^\[|\]$/g, "");
  } catch {
    return null;
  }
  const [head = "", tail, extra] = normalized.split("::");
  if (extra !== undefined) return null;
  const toGroups = (part: string) => (part === "" ? [] : part.split(":").map((g) => parseInt(g, 16)));
  const left = toGroups(head);
  const right = tail === undefined ? [] : toGroups(tail);
  const missing = 8 - left.length - right.length;
  if ((tail === undefined && missing !== 0) || missing < 0) return null;
  const groups = [...left, ...Array<number>(tail === undefined ? 0 : missing).fill(0), ...right];
  return groups.length === 8 && groups.every((g) => Number.isFinite(g)) ? groups : null;
}

/** Vrai pour un hôte local ou privé (SSRF) : localhost, *.local, IP littérales de boucle, privées, liaison locale, ::1, fc00::/7. */
export function isPrivateHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (host === "") return true;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".home.arpa")) return true;
  if (host.includes(":")) {
    const groups = expandIpv6(host);
    if (groups) {
      // ::/96 (IPv4 « compatible », obsolète) : refusé en bloc, sans chercher à juger l'IPv4 encapsulée.
      if (groups.slice(0, 6).every((g) => g === 0)) return true;
      // 6to4 (2002::/16) : l'IPv4 encapsulée suit le préfixe.
      if (groups[0] === 0x2002) return isPrivateHost(`${groups[1]! >> 8}.${groups[1]! & 255}.${groups[2]! >> 8}.${groups[2]! & 255}`);
    }
    if (host === "::" || host === "::1") return true;
    if (/^f[cd]/.test(host)) return true; // fc00::/7
    if (/^fe[89ab]/.test(host)) return true; // fe80::/10
    if (host.startsWith("::ffff:")) return true; // IPv4 encapsulée : refusée par prudence
    if (host.startsWith("64:ff9b:")) return true; // NAT64 (64:ff9b::/96) : peut viser une IPv4 privée
    return false;
  }
  const v4 = ipv4Parts(host);
  if (v4) {
    const [a, b] = v4 as [number, number];
    return (
      a === 0 ||
      a === 127 ||
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b <= 127) || // CGNAT 100.64.0.0/10
      (a === 198 && (b === 18 || b === 19)) // bancs d'essai 198.18.0.0/15
    );
  }
  return false;
}

/** Origine à interroger pour un domaine : https, sauf pour un hôte local quand les sites locaux sont autorisés (tests). Même choix pour la référence et le contrôle. */
export function siteOrigin(domain: string, allowLocalSites: boolean): string {
  const local = allowLocalSites && isPrivateHost(domain.replace(/:\d+$/, ""));
  return `${local ? "http" : "https"}://${domain}`;
}

/** Adresse renvoyée par le DNS, normalisée comme le fait l'analyseur d'adresses (formes IPv6 longues, IPv4 encapsulée). */
function normalizeAddress(address: string): string {
  if (!address.includes(":")) return address;
  try {
    return new URL(`http://[${address}]/`).hostname;
  } catch {
    return address;
  }
}

/**
 * Refuse un nom qui se résout (même en partie) vers une adresse privée, de boucle, lien-local, CGNAT, NAT64 ou IPv4 encapsulée privée.
 * Les IP littérales sont déjà jugées par `refusalReason`. Limite connue : l'adresse peut changer entre cette résolution et la connexion.
 */
async function dnsRefusal(u: URL, opts: FetchOptions): Promise<string | null> {
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (host.includes(":") || ipv4Parts(host)) return null;
  let addresses: string[];
  try {
    addresses = await (opts.resolve ?? defaultResolver)(host);
  } catch (e) {
    return `résolution DNS impossible (${maskSecrets(e instanceof Error ? e.message : String(e))})`;
  }
  if (addresses.length === 0) return "résolution DNS sans adresse";
  if (addresses.some((a) => isPrivateHost(normalizeAddress(a)))) return "le nom se résout vers une adresse locale ou privée";
  return null;
}

const hostKey = (u: URL): string => u.host.toLowerCase().replace(/^www\./, "");

/** Pourquoi cette adresse ne peut pas être interrogée, ou null si elle peut l'être. */
function refusalReason(u: URL, allowLocal: boolean): string | null {
  if (u.protocol !== "https:" && !(allowLocal && u.protocol === "http:")) return "protocole non autorisé (https attendu)";
  if (u.username !== "" || u.password !== "") return "adresse avec identifiants refusée";
  if (!allowLocal && isPrivateHost(u.hostname)) return "hôte local ou privé refusé";
  return null;
}

// ── Lecture d'une page (redirections à la main, délai, taille) ──

interface FetchedPage {
  status: number | null;
  finalUrl: string;
  headers: Headers | null;
  body: string;
  error: string | null;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

async function readBodyLimited(res: Response, max: number): Promise<string> {
  const body = res.body;
  if (!body) return (await res.text()).slice(0, max);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < max) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const room = max - total;
      chunks.push(value.length > room ? value.subarray(0, room) : value);
      total += Math.min(value.length, room);
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      /* flux déjà fermé */
    }
  }
  const buf = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    buf.set(c, offset);
    offset += c.length;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(buf);
}

const sleep = (ms: number) => (ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve());

/** Une requête, avec un nouvel essai unique en cas d'erreur réseau ou de 5xx. Ne suit pas les redirections. */
async function requestOnce(url: string, fetchImpl: typeof fetch, retryDelayMs: number): Promise<{ res: Response | null; error: string | null }> {
  let last: { res: Response | null; error: string | null } = { res: null, error: "aucune réponse" };
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) await sleep(retryDelayMs);
    try {
      const res = await fetchImpl(url, {
        method: "GET",
        redirect: "manual",
        credentials: "omit",
        headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.5" },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (res.status >= 500 && attempt === 0) {
        try {
          await res.body?.cancel();
        } catch {
          /* ignoré */
        }
        last = { res: null, error: `réponse ${res.status}` };
        continue;
      }
      return { res, error: null };
    } catch (e) {
      last = { res: null, error: maskSecrets(e instanceof Error ? e.message : String(e)) };
    }
  }
  return last;
}

async function fetchPage(startUrl: string, fetchImpl: typeof fetch, opts: FetchOptions): Promise<FetchedPage> {
  const allowLocal = opts.allowLocalSites === true;
  const retryDelayMs = opts.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  let start: URL;
  try {
    start = new URL(startUrl);
  } catch {
    return { status: null, finalUrl: startUrl, headers: null, body: "", error: "adresse invalide" };
  }
  const startRefusal = refusalReason(start, allowLocal);
  if (startRefusal) return { status: null, finalUrl: startUrl, headers: null, body: "", error: `Adresse refusée : ${startRefusal}.` };
  const startDns = allowLocal ? null : await dnsRefusal(start, opts);
  if (startDns) return { status: null, finalUrl: startUrl, headers: null, body: "", error: `Adresse refusée : ${startDns}.` };
  const domain = hostKey(start);

  let current = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const { res, error } = await requestOnce(current.href, fetchImpl, retryDelayMs);
    if (!res) return { status: null, finalUrl: current.href, headers: null, body: "", error: `Page injoignable : ${error ?? "erreur réseau"}.` };
    if (REDIRECT_STATUSES.has(res.status)) {
      const location = res.headers.get("location");
      try {
        await res.body?.cancel();
      } catch {
        /* ignoré */
      }
      if (!location) return { status: res.status, finalUrl: current.href, headers: res.headers, body: "", error: null };
      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        return { status: null, finalUrl: current.href, headers: null, body: "", error: "Redirection vers une adresse invalide." };
      }
      if (hostKey(next) !== domain) return { status: null, finalUrl: next.href, headers: null, body: "", error: "Redirection vers un autre domaine refusée." };
      const refusal = refusalReason(next, allowLocal);
      if (refusal) return { status: null, finalUrl: next.href, headers: null, body: "", error: `Redirection refusée : ${refusal}.` };
      const dns = allowLocal || next.host === current.host ? null : await dnsRefusal(next, opts);
      if (dns) return { status: null, finalUrl: next.href, headers: null, body: "", error: `Redirection refusée : ${dns}.` };
      current = next;
      continue;
    }
    let body = "";
    try {
      body = await readBodyLimited(res, MAX_BODY_BYTES);
    } catch (e) {
      return { status: res.status, finalUrl: current.href, headers: res.headers, body: "", error: `Lecture impossible : ${maskSecrets(e instanceof Error ? e.message : String(e))}` };
    }
    return { status: res.status, finalUrl: current.href, headers: res.headers, body, error: null };
  }
  return { status: null, finalUrl: current.href, headers: null, body: "", error: `Plus de ${MAX_REDIRECTS} redirections successives.` };
}

// ── Extraction ───────────────────────────────────────────────

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1]?.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

const cleanText = (raw: string): string | null => {
  const text = decodeEntities(raw.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
  return text === "" ? null : text.slice(0, 500);
};

function parseAttrs(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tag))) attrs[m[1]!.toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  return attrs;
}

export interface ParsedHtml {
  title: string | null;
  h1: string | null;
  metaNoindex: boolean;
  canonical: string | null;
}

export function parseHtml(html: string, baseUrl: string): ParsedHtml {
  const stripped = html.replace(/<!--[\s\S]*?-->/g, " ").replace(/<script\b[\s\S]*?<\/script\s*>/gi, " ").replace(/<style\b[\s\S]*?<\/style\s*>/gi, " ");
  const title = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(stripped);
  const h1 = /<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/i.exec(stripped);
  let metaNoindex = false;
  for (const tag of stripped.match(/<meta\b[^>]*>/gi) ?? []) {
    const a = parseAttrs(tag);
    const name = (a.name ?? "").toLowerCase();
    if ((name === "robots" || name === "googlebot") && /\b(noindex|none)\b/i.test(a.content ?? "")) metaNoindex = true;
  }
  let canonical: string | null = null;
  for (const tag of stripped.match(/<link\b[^>]*>/gi) ?? []) {
    const a = parseAttrs(tag);
    if (/\bcanonical\b/i.test(a.rel ?? "") && a.href) {
      try {
        canonical = new URL(a.href, baseUrl).href;
      } catch {
        canonical = a.href.trim() || null;
      }
      break;
    }
  }
  return { title: title ? cleanText(title[1]!) : null, h1: h1 ? cleanText(h1[1]!) : null, metaNoindex, canonical };
}

function snapshotFrom(url: string, page: FetchedPage): PageSnapshot {
  if (page.error || page.status === null) {
    return { url, status: page.status, title: null, h1: null, noindex: false, canonical: null, error: page.error ?? "Page injoignable." };
  }
  const headerNoindex = /noindex|none/i.test(page.headers?.get("x-robots-tag") ?? "");
  const parsed = page.status >= 200 && page.status < 300 ? parseHtml(page.body, page.finalUrl) : { title: null, h1: null, metaNoindex: false, canonical: null };
  return { url, status: page.status, title: parsed.title, h1: parsed.h1, noindex: headerNoindex || parsed.metaNoindex, canonical: parsed.canonical, error: null };
}

/**
 * Instantané d'une page du site EN LIGNE. Le domaine de départ est celui de `url` : toute redirection vers un autre hôte (hors « www. ») est
 * refusée et signalée dans `error`. Ne lève jamais.
 */
export async function capturePageSnapshot(url: string, fetchImpl?: typeof fetch, opts: FetchOptions = {}): Promise<PageSnapshot> {
  try {
    return snapshotFrom(url, await fetchPage(url, fetchImpl ?? fetch, opts));
  } catch (e) {
    return { url, status: null, title: null, h1: null, noindex: false, canonical: null, error: `Page injoignable : ${maskSecrets(e instanceof Error ? e.message : String(e))}` };
  }
}

// ── Chemins à contrôler ──────────────────────────────────────

const PLACEHOLDER_BASE = "https://chemin.invalide";

function normalizeDomain(domain: string): string {
  return domain.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, "").replace(/[/?#].*$/, "").replace(/^www\./, "");
}

/** Chemin normalisé (« /… », sans fragment) ou null si l'entrée est écartée (autre domaine, schéma étranger, vide). */
function normalizePath(entry: string, domain: string): string | null {
  const raw = entry.trim();
  if (raw === "") return null;
  try {
    if (/^([a-z][a-z0-9+.-]*:)?\/\//i.test(raw)) {
      const u = new URL(raw.startsWith("//") ? `https:${raw}` : raw);
      if (u.protocol !== "https:" && u.protocol !== "http:") return null;
      if (hostKey(u) !== domain) return null;
      return `${u.pathname}${u.search}`;
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return null; // mailto:, javascript:…
    const u = new URL(raw.startsWith("/") ? raw : `/${raw}`, PLACEHOLDER_BASE);
    return `${u.pathname}${u.search}`;
  } catch {
    return null;
  }
}

/** Chemin normalisé de la page d'une recommandation, ou null si elle est absente ou d'un autre domaine. */
export function recommendationPath(domain: string, pageUrl: string | null): string | null {
  return pageUrl ? normalizePath(pageUrl, normalizeDomain(domain)) : null;
}

/**
 * Chemins à contrôler : « / » toujours en premier, puis les pages clés, puis la page de la recommandation. Seuls les chemins du MÊME domaine sont
 * gardés, sans doublon ; au plus 15 (la page de la recommandation est conservée en priorité).
 */
export function pathsToCheck(domain: string, keyPages: readonly string[], pageUrl: string | null): string[] {
  const d = normalizeDomain(domain);
  const recPath = pageUrl ? normalizePath(pageUrl, d) : null;
  const keys: string[] = [];
  const seen = new Set<string>(["/"]);
  for (const entry of keyPages) {
    const p = normalizePath(entry, d);
    if (p === null || seen.has(p) || p === recPath) continue;
    seen.add(p);
    keys.push(p);
  }
  const room = MAX_PATHS - 1 - (recPath !== null && recPath !== "/" ? 1 : 0);
  const out = ["/", ...keys.slice(0, Math.max(0, room))];
  if (recPath !== null && recPath !== "/") out.push(recPath);
  return out;
}

// ── Instantané du site ───────────────────────────────────────

function countLocs(xml: string): string[] {
  const locs: string[] = [];
  const re = /<loc\b[^>]*>([\s\S]*?)<\/loc\s*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const v = decodeEntities(m[1]!.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")).trim();
    if (v !== "") locs.push(v);
  }
  return locs;
}

async function captureSitemap(origin: URL, fetchImpl: typeof fetch, opts: FetchOptions): Promise<{ status: number | null; urlCount: number | null }> {
  const page = await fetchPage(new URL("/sitemap.xml", origin).href, fetchImpl, opts);
  if (page.status === null || page.error) return { status: null, urlCount: null };
  if (page.status !== 200) return { status: page.status, urlCount: null };
  const locs = countLocs(page.body);
  if (!/<sitemapindex\b/i.test(page.body)) return { status: 200, urlCount: locs.length };
  // Index de sitemaps : on ne suit que les sitemaps du même domaine, en nombre borné.
  let total = 0;
  for (const loc of locs.slice(0, MAX_SUB_SITEMAPS)) {
    let sub: URL;
    try {
      sub = new URL(loc, origin);
    } catch {
      continue;
    }
    if (hostKey(sub) !== hostKey(origin) || /\.gz$/i.test(sub.pathname)) continue;
    const subPage = await fetchPage(sub.href, fetchImpl, opts);
    if (subPage.status === 200 && !subPage.error) total += countLocs(subPage.body).length;
  }
  return { status: 200, urlCount: total };
}

/** `Disallow: /` sous « User-agent: * » (groupes comme dans la norme : plusieurs agents peuvent partager des règles). */
export function robotsDisallowsAll(text: string): boolean {
  let agents: string[] = [];
  let inRules = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (line === "") continue;
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const field = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (field === "user-agent") {
      if (inRules) {
        agents = [];
        inRules = false;
      }
      agents.push(value.toLowerCase());
    } else if (field === "disallow" || field === "allow") {
      inRules = true;
      if (field === "disallow" && value === "/" && agents.includes("*")) return true;
    }
  }
  return false;
}

async function captureRobots(origin: URL, fetchImpl: typeof fetch, opts: FetchOptions): Promise<{ status: number | null; disallowAll: boolean }> {
  const page = await fetchPage(new URL("/robots.txt", origin).href, fetchImpl, opts);
  if (page.status === null || page.error) return { status: null, disallowAll: false };
  return { status: page.status, disallowAll: page.status === 200 && robotsDisallowsAll(page.body) };
}

/**
 * Instantané d'un site : chaque chemin (page), plus `sitemap.xml` et `robots.txt`. `origin` = « https://domaine » (jamais d'autre domaine).
 * Ne lève pas pour une page injoignable (l'erreur est dans le `PageSnapshot`) ; lève si l'origine est refusée ou si le site entier est injoignable.
 */
export async function captureSiteSnapshot(
  origin: string,
  paths: readonly string[],
  opts: { fetch?: typeof fetch; allowLocalSites?: boolean; now?: Date; retryDelayMs?: number; resolve?: HostResolver } = {},
): Promise<SiteBaselineSnapshot> {
  let base: URL;
  try {
    base = new URL(origin);
  } catch {
    throw new Error("Origine du site invalide.");
  }
  const refusal = refusalReason(base, opts.allowLocalSites === true);
  if (refusal) throw new Error(`Origine du site refusée : ${refusal}.`);
  const fetchImpl = opts.fetch ?? fetch;
  const fetchOpts: FetchOptions = { allowLocalSites: opts.allowLocalSites, retryDelayMs: opts.retryDelayMs, resolve: opts.resolve };

  const targets = [...new Set(paths)].slice(0, MAX_PATHS);
  const pages: PageSnapshot[] = new Array<PageSnapshot>(targets.length);
  let next = 0;
  const worker = async () => {
    while (next < targets.length) {
      const i = next++;
      let url: URL;
      try {
        url = new URL(targets[i]!, base);
      } catch {
        pages[i] = { url: targets[i]!, status: null, title: null, h1: null, noindex: false, canonical: null, error: "Chemin invalide." };
        continue;
      }
      if (hostKey(url) !== hostKey(base)) {
        pages[i] = { url: url.href, status: null, title: null, h1: null, noindex: false, canonical: null, error: "Chemin hors du domaine du site : refusé." };
        continue;
      }
      pages[i] = await capturePageSnapshot(url.href, fetchImpl, fetchOpts);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, targets.length) }, worker));

  if (pages.length > 0 && pages.every((p) => p.status === null)) {
    throw new Error(`Site injoignable : ${pages[0]!.error ?? "aucune page n'a répondu"}`);
  }
  const [sitemap, robots] = await Promise.all([captureSitemap(base, fetchImpl, fetchOpts), captureRobots(base, fetchImpl, fetchOpts)]);
  return { takenAt: (opts.now ?? new Date()).toISOString(), pages, sitemap, robots };
}

// ── Comparaison ──────────────────────────────────────────────

function pageKey(url: string): string {
  try {
    const u = new URL(url, PLACEHOLDER_BASE);
    return `${u.pathname}${u.search}`;
  } catch {
    return url;
  }
}

const trimSlash = (s: string) => s.replace(/\/+$/, "");

/** Même domaine (« www. » ignoré) pour deux adresses ; faux si l'une est invalide. */
function sameDomain(a: string, b: string): boolean {
  try {
    return hostKey(new URL(a)) === hostKey(new URL(b));
  } catch {
    return false;
  }
}

/**
 * Compare l'instantané d'après la mise en ligne à celui d'avant. Un constat par contrôle. Un défaut déjà présent avant la fusion n'est pas imputé
 * à la modification. Une page sans référence (page nouvelle) n'a que des contrôles absolus.
 * `opts.requiredPaths` : chemins (page de la recommandation) qui doivent répondre 200 QUOI QUE dise la référence (une page créée par la PR est
 * en 404 dans la référence) ; une page requise absente de l'instantané est un échec. Sa canonique peut se déplacer vers une autre page du domaine.
 */
export function compareWithBaseline(baseline: SiteBaselineSnapshot, current: SiteBaselineSnapshot, opts: { requiredPaths?: string[] } = {}): PostDeployFinding[] {
  const requiredKeys = new Set((opts.requiredPaths ?? []).map((p) => pageKey(p)));
  const baseByKey = new Map(baseline.pages.map((p) => [pageKey(p.url), p]));
  const findings: PostDeployFinding[] = [];
  const add = (check: PostDeployFinding["check"], url: string, ok: boolean, message: string) => findings.push({ check, url, ok, message });

  for (const page of current.pages) {
    const url = page.url;
    const before = baseByKey.get(pageKey(url));
    const beforeOk = !!before && before.status === 200 && !before.error;
    const responds = page.status === 200 && !page.error;
    const required = requiredKeys.has(pageKey(url));

    // Statut
    if (responds) add("PAGE_STATUS", url, true, "La page répond (200).");
    else if (before && !beforeOk && !required) add("PAGE_STATUS", url, true, `Défaut déjà présent avant la modification (${page.error ?? `réponse ${page.status}`}) : non imputé.`);
    else add("PAGE_STATUS", url, false, page.error ? `La page est injoignable : ${page.error}` : `La page répond ${page.status} au lieu de 200.`);

    // Erreurs serveur
    const is5xx = page.status !== null && page.status >= 500;
    if (!is5xx) add("PAGE_5XX", url, true, "Aucune erreur serveur.");
    else if (before && before.status !== null && before.status >= 500) add("PAGE_5XX", url, true, `Erreur serveur déjà présente avant la modification (${before.status}) : non imputée.`);
    else add("PAGE_5XX", url, false, `Erreur serveur ${page.status}.`);

    // Les contenus ne sont évalués que pour une page qui répond : le statut est déjà signalé.
    if (!responds) {
      add("PAGE_TITLE", url, true, "Titre non évalué (la page ne répond pas 200).");
      add("PAGE_H1", url, true, "H1 non évalué (la page ne répond pas 200).");
      add("PAGE_NOINDEX", url, true, "Indexabilité non évaluée (la page ne répond pas 200).");
      continue;
    }
    // Titre et H1 : régression seulement s'ils étaient présents avant (ou si la référence manque).
    for (const [check, label, now, was] of [
      ["PAGE_TITLE", "titre", page.title, before?.title],
      ["PAGE_H1", "H1", page.h1, before?.h1],
    ] as const) {
      if (now) add(check, url, true, `Le ${label} est présent.`);
      else if (before && beforeOk && !was) add(check, url, true, `Le ${label} était déjà absent avant la modification : non imputé.`);
      else add(check, url, false, `Le ${label} est absent${beforeOk ? " alors qu'il était présent avant la modification" : ""}.`);
    }

    // Indexabilité : noindex apparu, canonique déplacée ou vidée.
    const problems: string[] = [];
    if (page.noindex && !(beforeOk && before.noindex)) problems.push("la page est devenue « noindex »");
    const canonicalMoved = beforeOk && !!before.canonical && trimSlash(page.canonical ?? "") !== trimSlash(before.canonical);
    // Page de la recommandation : une canonique qui reste dans le domaine est acceptée (la modification peut la déplacer volontairement).
    const movedWithinDomain = required && !!page.canonical && sameDomain(page.canonical, url);
    if (canonicalMoved && !movedWithinDomain) {
      problems.push(page.canonical ? `la canonique a changé (${page.canonical})` : "la canonique a disparu");
    }
    if (problems.length > 0) add("PAGE_NOINDEX", url, false, `Régression d'indexabilité : ${problems.join(" ; ")}.`);
    else add("PAGE_NOINDEX", url, true, "Aucune régression d'indexabilité.");
  }

  const seen = new Set(current.pages.map((p) => pageKey(p.url)));
  for (const key of requiredKeys) {
    if (!seen.has(key)) add("PAGE_STATUS", key, false, "La page de la recommandation n'a pas été contrôlée : elle doit répondre 200.");
  }

  const root = current.pages[0] ? new URL(current.pages[0].url, PLACEHOLDER_BASE) : null;
  const originOf = root && root.origin !== PLACEHOLDER_BASE ? root.origin : "";
  const sitemapUrl = `${originOf}/sitemap.xml`;
  const robotsUrl = `${originOf}/robots.txt`;

  // Sitemap
  const sm = current.sitemap;
  const smBefore = baseline.sitemap;
  if (sm.status !== 200 && smBefore.status === 200) add("SITEMAP", sitemapUrl, false, `Le sitemap n'est plus accessible (${sm.status ?? "injoignable"}).`);
  else if (sm.status !== 200) add("SITEMAP", sitemapUrl, true, "Sitemap absent aussi avant la modification : non imputé.");
  else if (smBefore.urlCount && smBefore.urlCount > 0 && sm.urlCount !== null && sm.urlCount < smBefore.urlCount * SITEMAP_SHRINK_RATIO) {
    add("SITEMAP", sitemapUrl, false, `Le sitemap est nettement plus petit : ${sm.urlCount} adresses au lieu de ${smBefore.urlCount}.`);
  } else add("SITEMAP", sitemapUrl, true, "Le sitemap est en place.");

  // Robots
  const rb = current.robots;
  const rbBefore = baseline.robots;
  if (rb.disallowAll && !rbBefore.disallowAll) add("ROBOTS", robotsUrl, false, "Le fichier robots.txt interdit désormais tout le site (Disallow: /).");
  else if (rb.status !== 200 && rbBefore.status === 200) add("ROBOTS", robotsUrl, false, `Le fichier robots.txt n'est plus accessible (${rb.status ?? "injoignable"}).`);
  else add("ROBOTS", robotsUrl, true, "Le fichier robots.txt est correct.");

  return findings;
}

// ── Étape du cycle ───────────────────────────────────────────

const MINUTE = 60_000;
const errText = (e: unknown): string => maskSecrets(e instanceof Error ? e.message : String(e));
const isRace = (e: unknown) => e instanceof StatutModifieEntreTemps || e instanceof TransitionRefusee;

/** Résultat borné : les constats en échec d'abord, puis les réussis tant que le JSON reste sous le budget (le résultat doit rester lisible). */
function boundedResult(findings: PostDeployFinding[], now: Date): PostDeployResult {
  const failing = findings.filter((f) => !f.ok);
  const kept = [...failing];
  let size = JSON.stringify(failing).length;
  for (const f of findings.filter((x) => x.ok)) {
    size += JSON.stringify(f).length + 1;
    if (size > RESULT_JSON_BUDGET) break;
    kept.push(f);
  }
  return { ok: failing.length === 0, checkedAt: now.toISOString(), findings: kept };
}

function failureSummary(result: PostDeployResult): string {
  const failing = result.findings.filter((f) => !f.ok);
  return failing
    .slice(0, 3)
    .map((f) => f.message)
    .join(" ");
}

/** Dépendances de l'étape : celles du cycle, plus un résolveur DNS injectable (tests). */
export type ControleDeps = AutopilotStepDeps & { resolve?: HostResolver };

export async function runPostDeployChecks(ctx: StepContext, deps: ControleDeps = {}): Promise<StepOutcome> {
  const out = neutralOutcome();
  try {
    const rows = await prisma.autopilotRecState.findMany({
      where: {
        mergedBy: "AUTOPILOT",
        deployState: { in: ["SUCCEEDED", "NO_WORKFLOW"] },
        rollbackState: null,
        OR: [{ postDeployState: null }, { postDeployState: "PENDING" }],
        recommendation: { kind: "CODE", status: "DEPLOYING" },
      },
      select: { recommendationId: true, recommendation: { select: { id: true, siteId: true, title: true, prUrl: true, pageUrl: true } } },
      orderBy: { recommendationId: "asc" },
    });
    for (const row of rows) {
      try {
        if (await checkOne(ctx, deps, row.recommendation)) out.processed += 1;
      } catch (e) {
        out.errors.push(`Contrôle en ligne de ${row.recommendationId} : ${errText(e)}`);
      }
    }
  } catch (e) {
    out.errors.push(`Contrôle en ligne : ${errText(e)}`);
  }
  return out;
}

/**
 * Numéro du contrôle à faire (1, 2 ou 3) et moment où il est dû, d'après le dernier résultat en échec. `postDeployAt` garde l'instant du PREMIER
 * contrôle en échec ; `checkedAt` du résultat est celui du dernier contrôle (égal au premier tant qu'un seul contrôle a eu lieu).
 */
function nextCheck(state: { postDeployResult: PostDeployResult | null; postDeployAt: Date | null }): { attempt: 1 | 2 | 3; dueAt: Date | null } {
  const result = state.postDeployResult;
  const first = state.postDeployAt;
  if (!result || result.ok || !first) return { attempt: 1, dueAt: null };
  const last = new Date(result.checkedAt);
  const lastIsFirst = Math.abs(last.getTime() - first.getTime()) < 1000;
  if (lastIsFirst) return { attempt: 2, dueAt: new Date(first.getTime() + POSTCHECK_SCHEDULE_SECONDS[1] * 1000) };
  const dueAt = Math.max(first.getTime() + POSTCHECK_SCHEDULE_SECONDS[2] * 1000, last.getTime() + POSTCHECK_MIN_GAP_SECONDS * 1000);
  return { attempt: 3, dueAt: new Date(dueAt) };
}

/** Vrai si un contrôle a été fait pour cette recommandation. */
async function checkOne(
  ctx: StepContext,
  deps: ControleDeps,
  rec: { id: string; siteId: string; title: string; prUrl: string | null; pageUrl: string | null },
): Promise<boolean> {
  const state = await getRecState(rec.id);
  if (!state || !hasAutopilotMergeIntent(state) || !state.mergedAt) return false;
  if (state.postDeployState === "PASSED" || state.postDeployState === "FAILED") return false;
  const policy = await loadEffectivePolicy(rec.siteId);

  // Moment à partir duquel le site peut être contrôlé.
  let ready: Date;
  if (state.deployState === "SUCCEEDED") ready = state.deployFinishedAt ?? state.mergedAt;
  else if (state.deployState === "NO_WORKFLOW") ready = new Date(state.mergedAt.getTime() + DEPLOY_NO_WORKFLOW_GRACE_MINUTES * MINUTE);
  else return false;
  if (ctx.now.getTime() < ready.getTime() + policy.postDeploySettleSeconds * 1000) return false;

  // Contrôles espacés : un échec n'est final qu'au 3e contrôle (voir POSTCHECK_SCHEDULE_SECONDS).
  const { attempt, dueAt } = nextCheck(state);
  if (dueAt && ctx.now.getTime() < dueAt.getTime()) return false;

  const site = await findSiteRepo(rec.siteId);
  if (!site) throw new Error("domaine du site introuvable");
  const allowLocal = deps.allowLocalSites === true;
  const origin = siteOrigin(site.domain, allowLocal);
  const paths = pathsToCheck(site.domain, policy.keyPages, rec.pageUrl);
  const recPath = recommendationPath(site.domain, rec.pageUrl);

  let result: PostDeployResult;
  try {
    const current = await captureSiteSnapshot(origin, paths, { fetch: deps.fetch, allowLocalSites: allowLocal, now: ctx.now, resolve: deps.resolve });
    const baseline: SiteBaselineSnapshot = state.baselineSnapshot ?? {
      takenAt: ctx.now.toISOString(),
      pages: [],
      sitemap: { status: null, urlCount: null },
      robots: { status: null, disallowAll: false },
    };
    result = boundedResult(compareWithBaseline(baseline, current, { requiredPaths: recPath ? [recPath] : [] }), ctx.now);
  } catch (e) {
    result = { ok: false, checkedAt: ctx.now.toISOString(), findings: [{ check: "PAGE_STATUS", url: origin, ok: false, message: `Le site est injoignable : ${errText(e)}` }] };
  }

  const base = { siteId: rec.siteId, recommendationId: rec.id, prUrl: rec.prUrl };
  if (result.ok) {
    try {
      await moveRecommendation(rec.id, "DONE", {}, ctx.now);
    } catch (e) {
      if (isRace(e)) return false; // le statut a changé ailleurs : on ne marque rien, le cycle suivant relit l'état
      throw e;
    }
    await patchRecState(rec.id, { postDeployState: "PASSED", postDeployResult: result, postDeployAt: ctx.now });
    await recordEvent({ ...base, type: "POSTCHECK_OK", message: `Contrôle après mise en ligne réussi pour « ${rec.title} ».` }, ctx.now);
    // Queue a rendered/mobile revisit promptly, after the immediate HTML check.
    // A monitoring failure must not undo a truthful PASSED result.
    try {
      const { markWatchedPagesChanged } = await import("../operations/page-watch");
      await markWatchedPagesChanged(rec.siteId, paths, `POSTCHECK:${rec.id}`, ctx.now);
    } catch { /* The recurring deployment watcher retries independent monitoring. */ }
    return true;
  }

  if (attempt < 3) {
    // Échec non final : `postDeployAt` garde l'instant du premier échec, le résultat porte la date du dernier contrôle.
    await patchRecState(rec.id, { postDeployState: "PENDING", postDeployResult: result, ...(attempt === 1 ? { postDeployAt: ctx.now } : {}) });
    return true;
  }
  await patchRecState(rec.id, { postDeployState: "FAILED", postDeployResult: result, postDeployAt: ctx.now });
  await recordEvent(
    {
      ...base,
      type: "POSTCHECK_FAILED",
      severity: "WARNING",
      message: `Le contrôle après mise en ligne a échoué (3 contrôles successifs) : ${failureSummary(result)}`.slice(0, 480),
      detail: { findings: result.findings.filter((f) => !f.ok) },
    },
    ctx.now,
  );
  if (await setAttention(rec.id, "POSTCHECK_FAILED", ctx.now)) {
    await recordEvent({ ...base, type: "ATTENTION_RAISED", severity: "WARNING", message: "Validation demandée : le contrôle après mise en ligne a échoué.", detail: { reason: "POSTCHECK_FAILED" } }, ctx.now);
  }
  return true;
}
