/**
 * Lecture des pages web pour l'assistant de rédaction : pages concurrentes d'un brief et page du site à optimiser.
 *
 * Sécurité :
 * - les pages sont lues par le récupérateur sûr de l'audit (`createGuardedFetcher`) : adresses non publiques, ports, DNS, taille et délai
 *   sont contrôlés à CHAQUE saut ; aucun identifiant n'est jamais envoyé (le paramètre `credentials` n'est jamais renseigné) ;
 * - pour les pages concurrentes, les redirections sont suivies à la main (le récupérateur s'arrêterait à la sortie de l'hôte) : chaque saut
 *   repasse par le garde, la boucle et le nombre de sauts sont bornés ;
 * - le texte d'une page est une DONNÉE : il est restitué tel quel, jamais interprété comme une consigne (les prompts s'en chargent ailleurs).
 *
 * Une page illisible n'empêche jamais la lecture des autres : elle devient une entrée de `failures` avec un message en français,
 * sans secret ni chemin interne.
 */
import { Parser } from "htmlparser2";
import { getEnv } from "@/lib/env";
import { HttpError } from "@/lib/http";
import { buildUserAgent, createGuardedFetcher, FetchGuardError } from "@/lib/seo/audit/fetch-guard";
import { decodeHtml, extractHtml } from "@/lib/seo/audit/crawl-html";
import type { FetchResponse, GuardedFetcher } from "@/lib/seo/audit/crawl-types";
import { countWords, MAX_BRIEF_SOURCES } from "./types";

/* -------------------------------------------------------------------------- */
/* Types publics                                                               */
/* -------------------------------------------------------------------------- */

export interface ReadPage {
  /** Adresse demandée. */
  url: string;
  /** Adresse finale, après les redirections. */
  finalUrl: string;
  title: string;
  metaDescription: string | null;
  h1: string | null;
  lang: string | null;
  headings: { level: 2 | 3; text: string }[];
  /** Texte principal, blocs séparés par un saut de ligne, borné à 60 000 caractères. */
  text: string;
  wordCount: number;
  imagesCount: number;
  /** Date de lecture (ISO). */
  readAt: string;
}

export interface PageReadFailure {
  url: string;
  /** Raison en français, sans secret ni chemin interne. */
  reason: string;
}

export interface PageReaderDeps {
  fetcher?: GuardedFetcher;
  now?: () => Date;
  /** Pages lues en parallèle (4 par défaut). */
  concurrency?: number;
  /** Délai total par page, redirections comprises, en ms (10 000 par défaut). */
  timeoutMs?: number;
  /** Octets lus au plus par page (1,5 Mio par défaut). */
  maxBytes?: number;
  /** Redirections suivies au plus (4 par défaut). */
  maxRedirects?: number;
}

/* -------------------------------------------------------------------------- */
/* Constantes                                                                  */
/* -------------------------------------------------------------------------- */

export const PAGE_TEXT_MAX_CHARS = 60_000;
/** En dessous, une page concurrente est jugée sans texte exploitable. */
export const PAGE_MIN_WORDS = 80;

const DEFAULT_CONCURRENCY = 4;
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_BYTES = 1_572_864;
const DEFAULT_MAX_REDIRECTS = 4;
const MAX_HEADINGS = 100;
const HEADING_MAX_CHARS = 200;
/** Garde-fou mémoire : au-delà, les blocs suivants sont ignorés (bien plus que les 60 000 caractères conservés). */
const COLLECT_MAX_CHARS = 400_000;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const ACCEPT_HTML = "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1";

/* -------------------------------------------------------------------------- */
/* Extraction du texte                                                         */
/* -------------------------------------------------------------------------- */

/** Éléments dont le contenu n'est pas du texte principal. */
const IGNORED_TAGS = new Set(["script", "style", "noscript", "template", "svg", "iframe", "nav", "header", "footer", "aside", "form", "head"]);

/** Éléments qui terminent un bloc de texte. */
const BLOCK_TAGS = new Set([
  "p", "li", "ul", "ol", "dl", "dt", "dd", "h1", "h2", "h3", "h4", "h5", "h6", "td", "th", "tr", "table", "thead", "tbody", "tfoot",
  "blockquote", "div", "section", "article", "main", "br", "hr", "pre", "figure", "figcaption", "details", "summary", "address", "body",
]);

/** Balises que l'on ne rejette jamais d'après leurs classes (un `<body class="cookie-ok">` ne doit pas vider la page). */
const NEVER_IGNORED_BY_ATTRIBUTE = new Set(["html", "body", "main", "article"]);
const IGNORED_ATTRIBUTE = /cookie|consent|breadcrumb/i;

interface OpenElement {
  name: string;
  ignored: boolean;
  block: boolean;
  main: boolean;
  heading: 2 | 3 | null;
  headingInMain: boolean;
}

function compact(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

interface ExtractedText {
  text: string;
  headings: { level: 2 | 3; text: string }[];
}

/** Une seule passe sur le document : texte principal par blocs et intertitres H2 / H3. */
function extractMainText(html: string): ExtractedText {
  const bodyBlocks: string[] = [];
  const mainBlocks: string[] = [];
  const bodyHeadings: { level: 2 | 3; text: string }[] = [];
  const mainHeadings: { level: 2 | 3; text: string }[] = [];
  const stack: OpenElement[] = [];
  let ignoredDepth = 0;
  let mainDepth = 0;
  let collected = 0;
  let buffer = "";
  let headingBuffer: string | null = null;

  const flush = () => {
    const block = compact(buffer);
    buffer = "";
    if (!block || collected > COLLECT_MAX_CHARS) return;
    collected += block.length + 1;
    bodyBlocks.push(block);
    if (mainDepth > 0) mainBlocks.push(block);
  };

  const closeElement = (el: OpenElement) => {
    if (el.heading !== null && headingBuffer !== null) {
      const text = compact(headingBuffer).slice(0, HEADING_MAX_CHARS);
      headingBuffer = null;
      if (text) {
        if (bodyHeadings.length < MAX_HEADINGS) bodyHeadings.push({ level: el.heading, text });
        if (el.headingInMain && mainHeadings.length < MAX_HEADINGS) mainHeadings.push({ level: el.heading, text });
      }
    }
    if (el.block || el.ignored) flush();
    if (el.ignored) ignoredDepth -= 1;
    if (el.main) mainDepth -= 1;
  };

  const parser = new Parser(
    {
      onopentag(name, attribs) {
        const ignoredByAttribute =
          !NEVER_IGNORED_BY_ATTRIBUTE.has(name) && (IGNORED_ATTRIBUTE.test(attribs.class ?? "") || IGNORED_ATTRIBUTE.test(attribs.id ?? ""));
        const ignored = IGNORED_TAGS.has(name) || ignoredByAttribute;
        const block = BLOCK_TAGS.has(name);
        const visible = ignoredDepth === 0;
        if (block || ignored) flush();
        const main = visible && !ignored && (name === "main" || name === "article");
        const heading = visible && !ignored && (name === "h2" || name === "h3") ? (name === "h2" ? 2 : 3) : null;
        if (ignored) ignoredDepth += 1;
        if (main) mainDepth += 1;
        if (heading !== null) headingBuffer = "";
        stack.push({ name, ignored, block, main, heading, headingInMain: mainDepth > 0 });
      },
      ontext(data) {
        if (ignoredDepth > 0 || collected > COLLECT_MAX_CHARS) return;
        buffer += data;
        if (headingBuffer !== null) headingBuffer += data;
      },
      onclosetag(name) {
        let index = -1;
        for (let i = stack.length - 1; i >= 0; i--) {
          if (stack[i].name === name) {
            index = i;
            break;
          }
        }
        if (index < 0) return;
        while (stack.length > index) closeElement(stack.pop()!);
      },
    },
    { decodeEntities: true },
  );
  parser.write(html);
  parser.end();
  while (stack.length > 0) closeElement(stack.pop()!);
  flush();

  // Si la page a un <main> ou un <article> non vide, on ne garde que lui ; sinon tout le corps.
  const useMain = mainBlocks.length > 0;
  return { text: (useMain ? mainBlocks : bodyBlocks).join("\n"), headings: useMain ? mainHeadings : bodyHeadings };
}

/**
 * Extrait d'une page HTML déjà décodée : titre, méta-description, H1, langue, images, intertitres et texte principal.
 * Fonction pure, sans réseau ; ne lève jamais d'exception (un document inutilisable donne une page vide).
 */
export function extractPage(html: string, pageUrl: string, now: Date = new Date()): ReadPage {
  const page: ReadPage = {
    url: pageUrl,
    finalUrl: pageUrl,
    title: "",
    metaDescription: null,
    h1: null,
    lang: null,
    headings: [],
    text: "",
    wordCount: 0,
    imagesCount: 0,
    readAt: now.toISOString(),
  };
  try {
    const meta = extractHtml({ html: html ?? "", pageUrl, headers: {}, normalize: (raw) => raw, inScope: () => false });
    page.title = meta.title ?? "";
    page.metaDescription = meta.metaDescription;
    page.h1 = meta.h1;
    page.lang = meta.lang;
    page.imagesCount = meta.imagesCount;
  } catch {
    /* métadonnées illisibles : on garde les valeurs vides */
  }
  try {
    const { text, headings } = extractMainText(html ?? "");
    page.text = text.length > PAGE_TEXT_MAX_CHARS ? text.slice(0, PAGE_TEXT_MAX_CHARS).trimEnd() : text;
    page.headings = headings;
    page.wordCount = countWords(page.text);
  } catch {
    /* texte illisible : page vide */
  }
  return page;
}

/* -------------------------------------------------------------------------- */
/* Lecture réseau                                                              */
/* -------------------------------------------------------------------------- */

/** Raison d'échec en français, sans secret ni chemin interne. */
class PageIssue extends Error {}

function appUrl(): string {
  try {
    return getEnv().APP_URL;
  } catch {
    return "http://localhost:3000";
  }
}

function defaultFetcher(domain: string, anyHost: boolean, timeoutMs: number, maxBytes: number): GuardedFetcher {
  return createGuardedFetcher({
    domain,
    // Le robot se présente comme le robot d'audit ; aucun identifiant n'est jamais renseigné.
    userAgent: buildUserAgent("DESKTOP", appUrl()),
    allowAnyHost: anyHost,
    defaultTimeoutMs: timeoutMs,
    defaultMaxBytes: maxBytes,
  });
}

function describeFetchError(error: unknown): string {
  if (error instanceof FetchGuardError) {
    switch (error.code) {
      case "TIMEOUT":
        return "Délai dépassé : la page n'a pas répondu à temps.";
      case "PRIVATE_ADDRESS":
        return "Adresse refusée : elle pointe vers un réseau non public.";
      case "BAD_PORT":
        return "Port refusé : seuls les ports web habituels sont lus.";
      case "BAD_URL":
        return `Adresse refusée : ${error.message.replace(/^Adresse refusée\s*:\s*/i, "").replace(/\.$/, "")}.`;
      case "DNS":
        return "Nom de domaine introuvable.";
      case "TLS":
        return error.message;
      case "ABORTED":
        return "Connexion interrompue pendant la lecture de la page.";
      case "CONNECT":
        return "Connexion impossible au site.";
      case "OUT_OF_SCOPE":
        return "Adresse hors du site : lecture refusée.";
      default:
        return "Lecture impossible.";
    }
  }
  return "Lecture impossible : erreur inattendue.";
}

function mediaType(response: FetchResponse): string {
  return (response.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
}

/** Vérifie la réponse finale et en tire la page. Lève `PageIssue` (message en français) si elle est inutilisable. */
function pageFromResponse(response: FetchResponse, url: string, finalUrl: string, now: Date): ReadPage {
  if (REDIRECT_STATUSES.has(response.status)) throw new PageIssue("Redirection sans destination exploitable.");
  if (response.status >= 400 || response.status < 200) throw new PageIssue(`La page répond avec une erreur (statut ${response.status}).`);
  const type = mediaType(response);
  if (type && !/html/.test(type)) {
    throw new PageIssue(`Page non HTML (type ${type.replace(/[^\w./+-]/g, "").slice(0, 60) || "inconnu"}) : seul le texte des pages web est lu.`);
  }
  const html = decodeHtml(response.body, response.headers["content-type"]);
  const page = extractPage(html, finalUrl, now);
  page.url = url;
  page.finalUrl = finalUrl;
  return page;
}

/** Lit une page concurrente en suivant les redirections à la main (chaque saut repasse par le garde). */
async function readOneCompetitor(url: string, fetcher: GuardedFetcher, o: Required<Omit<PageReaderDeps, "fetcher" | "now" | "concurrency">>, now: Date): Promise<ReadPage> {
  const deadline = Date.now() + o.timeoutMs;
  const visited = new Set<string>();
  let current = url;
  for (let redirects = 0; ; redirects++) {
    visited.add(current);
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new PageIssue("Délai dépassé : la page n'a pas répondu à temps.");
    let response: FetchResponse;
    try {
      response = await fetcher.fetchOnce({ url: current, method: "GET", maxBytes: o.maxBytes, timeoutMs: remaining, accept: ACCEPT_HTML });
    } catch (e) {
      throw new PageIssue(describeFetchError(e));
    }
    const location = response.headers.location;
    if (!REDIRECT_STATUSES.has(response.status) || !location) {
      const page = pageFromResponse(response, url, current, now);
      if (page.wordCount < PAGE_MIN_WORDS) throw new PageIssue("Page sans texte exploitable : contenu chargé par JavaScript ?");
      return page;
    }
    let target: URL;
    try {
      target = new URL(location, current);
    } catch {
      throw new PageIssue("Redirection vers une adresse illisible.");
    }
    if (target.protocol !== "http:" && target.protocol !== "https:") throw new PageIssue("Redirection vers une adresse non web : refusée.");
    target.hash = "";
    if (redirects >= o.maxRedirects) throw new PageIssue(`Trop de redirections (plus de ${o.maxRedirects}).`);
    if (visited.has(target.href)) throw new PageIssue("Boucle de redirections.");
    current = target.href;
  }
}

function resolveOptions(deps: PageReaderDeps) {
  return {
    timeoutMs: deps.timeoutMs && deps.timeoutMs > 0 ? deps.timeoutMs : DEFAULT_TIMEOUT_MS,
    maxBytes: deps.maxBytes && deps.maxBytes > 0 ? deps.maxBytes : DEFAULT_MAX_BYTES,
    maxRedirects: deps.maxRedirects !== undefined && deps.maxRedirects >= 0 ? Math.floor(deps.maxRedirects) : DEFAULT_MAX_REDIRECTS,
  };
}

/**
 * Lit les pages concurrentes d'un brief : au plus `MAX_BRIEF_SOURCES` adresses http(s) distinctes, lues en parallèle (bornées).
 * Une page illisible (erreur, non HTML, délai, adresse non publique, trop de redirections, moins de 80 mots) est signalée dans
 * `failures` sans jamais faire échouer les autres. Les résultats gardent l'ordre des adresses reçues.
 */
export async function readCompetitorPages(urls: string[], deps: PageReaderDeps = {}): Promise<{ pages: ReadPage[]; failures: PageReadFailure[] }> {
  const options = resolveOptions(deps);
  const now = deps.now ?? (() => new Date());
  const fetcher = deps.fetcher ?? defaultFetcher("exemple.invalid", true, options.timeoutMs, options.maxBytes);
  const concurrency = Math.max(1, Math.floor(deps.concurrency ?? DEFAULT_CONCURRENCY));

  type Entry = { url: string; outcome: ReadPage | PageReadFailure | null };
  const entries: Entry[] = [];
  const seen = new Set<string>();
  let accepted = 0;
  for (const raw of urls ?? []) {
    const text = (raw ?? "").trim();
    let parsed: URL | null = null;
    try {
      parsed = new URL(text);
    } catch {
      parsed = null;
    }
    if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) {
      entries.push({ url: text.slice(0, 300), outcome: { url: text.slice(0, 300), reason: "Adresse refusée : seules les adresses http et https sont lues." } });
      continue;
    }
    parsed.hash = "";
    if (seen.has(parsed.href)) continue;
    seen.add(parsed.href);
    if (accepted >= MAX_BRIEF_SOURCES) continue;
    accepted += 1;
    entries.push({ url: parsed.href, outcome: null });
  }

  const todo = entries.filter((e) => e.outcome === null);
  let next = 0;
  const worker = async () => {
    for (;;) {
      const entry = todo[next++];
      if (!entry) return;
      try {
        entry.outcome = await readOneCompetitor(entry.url, fetcher, options, now());
      } catch (e) {
        entry.outcome = { url: entry.url, reason: e instanceof PageIssue ? e.message : "Lecture impossible : erreur inattendue." };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, todo.length) }, worker));

  const pages: ReadPage[] = [];
  const failures: PageReadFailure[] = [];
  for (const entry of entries) {
    const outcome = entry.outcome;
    if (!outcome) continue;
    if ("reason" in outcome) failures.push(outcome);
    else pages.push(outcome);
  }
  return { pages, failures };
}

/** Codes du garde qui désignent une adresse refusée : l'erreur est relayée telle quelle à l'appelant. */
const REFUSED_ADDRESS_CODES = new Set(["OUT_OF_SCOPE", "BAD_URL", "BAD_PORT", "PRIVATE_ADDRESS"]);

/**
 * Lit une page du site (optimisation d'une page existante). Le récupérateur est limité au domaine du site : une adresse hors domaine
 * lève `FetchGuardError` (code OUT_OF_SCOPE), comme toute adresse refusée (illisible, port, adresse non publique). Une page non HTML,
 * en erreur (statut 400 et plus), en boucle de redirections ou qui redirige hors du site lève `HttpError` 422 ; une panne de lecture
 * (délai, réseau, certificat) lève `HttpError` 502. Tous les messages sont en français et sans secret.
 */
export async function readSitePage(url: string, domain: string, deps: PageReaderDeps = {}): Promise<ReadPage> {
  const options = resolveOptions(deps);
  const now = deps.now ?? (() => new Date());
  const fetcher = deps.fetcher ?? defaultFetcher(domain, false, options.timeoutMs, options.maxBytes);
  let result;
  try {
    result = await fetcher.fetchFollow(
      { url, method: "GET", maxBytes: options.maxBytes, timeoutMs: options.timeoutMs, accept: ACCEPT_HTML },
      { maxHops: options.maxRedirects },
    );
  } catch (e) {
    if (e instanceof FetchGuardError && !REFUSED_ADDRESS_CODES.has(e.code)) throw new HttpError(502, describeFetchError(e));
    throw e;
  }
  if (result.loop) throw new HttpError(422, "La page tourne en boucle de redirections.");
  if (result.tooManyRedirects) throw new HttpError(422, `La page redirige trop de fois (plus de ${options.maxRedirects}).`);
  if (result.leftDomain) throw new HttpError(422, "La page redirige vers un autre site : lecture refusée.");
  try {
    return pageFromResponse(result.response, url, result.finalUrl, now());
  } catch (e) {
    if (e instanceof PageIssue) throw new HttpError(422, e.message);
    throw e;
  }
}
