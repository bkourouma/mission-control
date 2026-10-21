/**
 * Lecture des sitemaps (lot 1 « seo-audit ») : analyse XML en flux (htmlparser2), fichier texte, index récursifs, gzip.
 * Passe par le GuardedFetcher ; les erreurs de récupération sont consignées dans le résultat, jamais levées.
 */
import { gunzipSync, constants as zlibConstants } from "node:zlib";
import { Parser } from "htmlparser2";
import type { AuditSiteFactsExtended, GuardedFetcher, UrlNormalizer } from "./crawl-types";
import { describeFetchError } from "./robots";

export type SitemapKind = "urlset" | "index" | "invalid";

export type ParsedSitemap = {
  kind: SitemapKind;
  locs: string[];
  error?: string;
  /** Vrai si la lecture s'est arrêtée au plafond d'adresses d'un même fichier. */
  truncated?: boolean;
};

export type SitemapEntry = AuditSiteFactsExtended["sitemaps"][number];

/** Corps lu au plus (25 Mio) et sortie de décompression bornée (50 Mio). */
export const SITEMAP_MAX_BYTES = 25 * 1024 * 1024;
export const SITEMAP_MAX_INFLATED = 50 * 1024 * 1024;
/** Plafond d'adresses retenues par fichier (mémoire bornée). */
const MAX_LOCS_PER_FILE = 250_000;
const CHUNK = 64 * 1024;

// ───────────── Analyse ─────────────

/** Analyse un sitemap XML (urlset ou index) ou un fichier texte « une URL par ligne ». Tout autre contenu : « invalid ». */
export function parseSitemapXml(input: string | Buffer, opts: { maxLocs?: number } = {}): ParsedSitemap {
  const maxLocs = opts.maxLocs ?? MAX_LOCS_PER_FILE;
  let text = typeof input === "string" ? input : input.toString("utf8");
  text = text.replace(/^﻿/, "");
  const trimmed = text.trimStart();
  if (!trimmed) return { kind: "invalid", locs: [], error: "Le fichier est vide." };

  // Fichier texte : une adresse http(s) par ligne.
  if (!trimmed.startsWith("<")) return parseTextSitemap(text, maxLocs);

  const locs: string[] = [];
  const stack: string[] = [];
  let root: string | null = null;
  let buffer: string | null = null;
  let full = false;

  const parser = new Parser(
    {
      onopentag(name) {
        const tag = name.toLowerCase();
        if (root === null) root = tag;
        const parent = stack[stack.length - 1];
        stack.push(tag);
        if (tag === "loc" && (parent === "url" || parent === "sitemap") && stack.length === 3) buffer = "";
      },
      ontext(chunk) {
        if (buffer !== null) buffer += chunk;
      },
      onclosetag(name) {
        const tag = name.toLowerCase();
        if (tag === "loc" && buffer !== null) {
          const value = buffer.trim();
          buffer = null;
          if (value) {
            if (locs.length < maxLocs) locs.push(value);
            else full = true;
          }
        }
        stack.pop();
      },
    },
    { xmlMode: true, decodeEntities: true },
  );

  for (let i = 0; i < text.length && !full; i += CHUNK) parser.write(text.slice(i, i + CHUNK));
  if (!full) parser.end();

  if (root === "urlset") return { kind: "urlset", locs, ...(full ? { truncated: true } : {}) };
  if (root === "sitemapindex") return { kind: "index", locs, ...(full ? { truncated: true } : {}) };
  return { kind: "invalid", locs: [], error: "Le contenu n'est pas un sitemap (balise <urlset> ou <sitemapindex> introuvable)." };
}

function parseTextSitemap(text: string, maxLocs: number): ParsedSitemap {
  const locs: string[] = [];
  let truncated = false;
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (!/^https?:\/\/\S+$/i.test(line)) {
      return { kind: "invalid", locs: [], error: "Le contenu n'est ni un sitemap XML ni une liste d'adresses." };
    }
    if (locs.length < maxLocs) locs.push(line);
    else {
      truncated = true;
      break;
    }
  }
  if (locs.length === 0) return { kind: "invalid", locs: [], error: "Le fichier est vide." };
  return { kind: "urlset", locs, ...(truncated ? { truncated: true } : {}) };
}

// ───────────── Adresses candidates ─────────────

/** Adresses déclarées dans robots.txt ; à défaut `/sitemap.xml` puis `/sitemap_index.xml` à la racine du site. */
export function sitemapCandidates(originUrl: string, declared: string[]): string[] {
  if (declared.length > 0) return [...declared];
  try {
    return [new URL("/sitemap.xml", originUrl).toString(), new URL("/sitemap_index.xml", originUrl).toString()];
  } catch {
    return [];
  }
}

// ───────────── Chargement ─────────────

export type LoadSitemapsOptions = {
  fetcher: GuardedFetcher;
  starts: string[];
  declared: string[];
  normalize: UrlNormalizer;
  inScope: (url: string) => boolean;
  maxUrls: number;
  maxSitemaps?: number;
  maxDepth?: number;
};

export type LoadSitemapsResult = { urls: Set<string>; sitemaps: SitemapEntry[]; truncated: boolean };

/** Décompresse un corps gzip (signature 1f 8b) en bornant la sortie ; tolère un flux tronqué. */
function inflateIfGzip(body: Buffer): Buffer {
  if (body.length >= 2 && body[0] === 0x1f && body[1] === 0x8b) {
    return gunzipSync(body, { maxOutputLength: SITEMAP_MAX_INFLATED, finishFlush: zlibConstants.Z_SYNC_FLUSH });
  }
  return body;
}

/**
 * Charge les sitemaps de départ puis, pour un index, ses enfants (récursion bornée, jamais deux fois la même adresse).
 * Seules les adresses de la portée sont retenues (normalisées, dédoublonnées), jusqu'à `maxUrls`.
 * Sans sitemap déclaré, s'arrête au premier candidat trouvé.
 */
export async function loadSitemaps(opts: LoadSitemapsOptions): Promise<LoadSitemapsResult> {
  const { fetcher, normalize, inScope, maxUrls } = opts;
  const maxSitemaps = opts.maxSitemaps ?? 50;
  const maxDepth = opts.maxDepth ?? 3;
  const urls = new Set<string>();
  const sitemaps: SitemapEntry[] = [];
  const visited = new Set<string>();
  const declaredSet = new Set<string>();
  for (const d of opts.declared) {
    const n = normalize(d);
    if (n) declaredSet.add(n);
  }
  let truncated = false;
  let stop = false;

  const addPageUrl = (raw: string, base: string): void => {
    const n = normalize(raw, base);
    if (!n || !inScope(n) || urls.has(n)) return;
    if (urls.size >= maxUrls) {
      truncated = true;
      stop = true;
      return;
    }
    urls.add(n);
  };

  /** Charge un sitemap ; renvoie son entrée (null si déjà vu ou hors plafond). */
  const load = async (rawUrl: string, depth: number): Promise<SitemapEntry | null> => {
    const url = normalize(rawUrl);
    if (!url || visited.has(url)) return null;
    if (sitemaps.length >= maxSitemaps) {
      truncated = true;
      return null;
    }
    visited.add(url);
    const entry: SitemapEntry = { url, found: false, urlCount: null, status: null, declaredInRobots: declaredSet.has(url), isIndex: false, error: null };
    sitemaps.push(entry);

    let parsed: ParsedSitemap;
    try {
      const result = await fetcher.fetchFollow({ url, method: "GET", maxBytes: SITEMAP_MAX_BYTES, accept: "application/xml,text/xml,text/plain,*/*;q=0.5" }, { maxHops: 5 });
      const res = result.response;
      entry.status = res.status;
      if (res.status < 200 || res.status >= 300) {
        entry.error = res.status >= 300 && res.status < 400 ? "Redirection non suivie ou trop longue." : `Le serveur a répondu par le code ${res.status}.`;
        return entry;
      }
      if (res.truncated) truncated = true;
      let body: Buffer;
      try {
        body = inflateIfGzip(res.body);
      } catch {
        entry.error = "Décompression impossible (fichier corrompu ou trop volumineux).";
        return entry;
      }
      parsed = parseSitemapXml(body);
    } catch (error) {
      entry.error = `Le sitemap n'a pas pu être récupéré (${describeFetchError(error)}).`;
      return entry;
    }

    if (parsed.kind === "invalid") {
      entry.error = parsed.error ?? "Le contenu n'est pas un sitemap valide.";
      return entry;
    }
    if (parsed.truncated) truncated = true;
    entry.found = true;
    entry.isIndex = parsed.kind === "index";

    if (parsed.kind === "urlset") {
      entry.urlCount = parsed.locs.length;
      for (const loc of parsed.locs) {
        addPageUrl(loc, url);
        if (stop) break;
      }
      return entry;
    }

    // Index : total des adresses de ses enfants.
    let total = 0;
    if (depth >= maxDepth) {
      if (parsed.locs.length > 0) truncated = true;
    } else {
      for (const child of parsed.locs) {
        if (stop) break;
        const childEntry = await load(child, depth + 1);
        if (childEntry && childEntry.found) total += childEntry.urlCount ?? 0;
      }
    }
    entry.urlCount = total;
    return entry;
  };

  for (const start of opts.starts) {
    if (stop) break;
    const entry = await load(start, 0);
    if (entry?.found && opts.declared.length === 0) break;
  }

  return { urls, sitemaps, truncated };
}
