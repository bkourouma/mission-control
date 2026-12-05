/**
 * Extraction fidèle d'une page HTML pour le robot d'audit.
 *
 * `decodeHtml` transforme les octets reçus en texte (charset de l'en-tête, sinon de la page, sinon UTF-8).
 * `extractHtml` lit ce texte en flux avec htmlparser2 (gestionnaires d'événements, aucun arbre DOM) : la mémoire reste bornée
 * même pour un document de 5 Mo. Fonctions pures, sans réseau ni base ; aucune exception ne remonte à l'appelant.
 */
import { createHash } from "node:crypto";
import { Parser } from "htmlparser2";
import type { HreflangEntry, SecurityHeadersFacts } from "./types";
import { classifyImage, securityHeadersFrom, type PictureSource } from "./crawl-measures";
import { computeSimhash } from "./simhash";
import type { UrlNormalizer } from "./crawl-types";
import { createStructuredCollector } from "./structured-extract";
import type { SchemaDoc } from "./structured-types";

// ───────────── Types ─────────────

/** Un lien sortant d'une page, dédoublonné par adresse cible (voir `ExtractedHtml.links`). */
export type ExtractedLink = {
  /** Interne : adresse normalisée par `normalize`. Externe : adresse absolue sans fragment (2000 caractères au plus). */
  toUrl: string;
  /** Vrai si l'adresse absolue satisfait `inScope`. */
  isInternal: boolean;
  /** Vrai seulement si TOUTES les occurrences du lien portent rel="nofollow". */
  nofollow: boolean;
  /** Première ancre non vide : texte compacté (120 caractères au plus), sinon `alt` d'une image contenue, sinon null. */
  anchor: string | null;
};

/** Entrée de `extractHtml`. */
export type ExtractHtmlInput = {
  /** Document HTML déjà décodé (voir `decodeHtml`). */
  html: string;
  /** URL finale de la page : base des liens relatifs, sauf si la page contient `<base href>`. */
  pageUrl: string;
  /** En-têtes de la réponse, en minuscules (on lit `x-robots-tag`). */
  headers: Record<string, string>;
  normalize: UrlNormalizer;
  /** Vrai si l'adresse absolue est dans la portée suivie (lien interne). */
  inScope: (url: string) => boolean;
};

/** Ce que le robot retient d'une page HTML ; alimente les colonnes d'`AuditPageData`. */
export type ExtractedHtml = {
  /** Premier `<title>`, espaces compactés ; null si absent ou vide. */
  title: string | null;
  titleLength: number | null;
  /** `<meta name="description">` (nom insensible à la casse), même règle que le titre. */
  metaDescription: string | null;
  metaDescriptionLength: number | null;
  /** Premier H1 non vide. */
  h1: string | null;
  /** Nombre de H1 non vides. */
  h1Count: number;
  /** Adresse absolue normalisée de `<link rel="canonical">`, ou null. */
  canonical: string | null;
  /** Contenus des meta robots et googlebot, en minuscules, joints par « , » ; null si aucune. */
  robotsMeta: string | null;
  /** Valeur brute de l'en-tête X-Robots-Tag, en minuscules ; null si absent. */
  xRobotsTag: string | null;
  /** « noindex » ou « none » dans les meta robots/googlebot ou dans X-Robots-Tag (préfixes de robot pris en compte). */
  noindex: boolean;
  /** « nofollow » ou « none » dans les mêmes sources. */
  nofollowAll: boolean;
  hreflang: HreflangEntry[];
  /** Attribut lang de `<html>` tel qu'écrit ; null si absent ou vide. */
  lang: string | null;
  imagesCount: number;
  /** Images SANS attribut alt (alt="" décoratif n'est pas compté). */
  imagesWithoutAlt: number;
  /** Types schema.org (JSON-LD et microdata), forme courte, sans doublon, dans l'ordre de première apparition. */
  schemaTypes: string[];
  /** Blocs JSON-LD illisibles. */
  schemaInvalidCount: number;
  /** Données structurées bornées (JSON-LD, microdata, RDFa) ; toujours un document, vide si la page n'en contient pas. */
  schemaItems: SchemaDoc;
  /** Éléments qui chargent une ressource en http:// sur une page https (les liens `<a>` ne comptent pas). */
  mixedContentCount: number;
  /** Nombre de mots du texte visible ; null s'il n'y a ni `<body>` ni texte. */
  wordCount: number | null;
  /** SHA-1 hexadécimal du texte visible en minuscules, espaces compactés ; null si le texte est vide. */
  contentHash: string | null;
  /** Empreinte simhash (16 hex) du même texte visible que `contentHash` ; null si le texte est vide. */
  simhash: string | null;
  /** En-têtes de sécurité (réponse HTTP + balises meta). */
  /** null si la mesure a échoué (exception isolée) : les autres champs restent remplis. */
  securityHeaders: SecurityHeadersFacts | null;
  /** Images dans un format ancien (ni WebP, ni AVIF, ni SVG). */
  /** null si la mesure a échoué (exception isolée). */
  imagesLegacyFormat: number | null;
  /** Images dont l'attribut width ou height manque ou est vide. */
  /** Images dont la largeur OU la hauteur manque ; null si la mesure a échoué. */
  imagesWithoutSize: number | null;
  /** Liens dans l'ordre du document, non plafonnés (le robot applique son plafond). */
  links: ExtractedLink[];
  /** Nombre de cibles DISTINCTES internes (exact, non plafonné). */
  internalLinksOut: number;
  /** Nombre de cibles DISTINCTES externes (exact, non plafonné). */
  externalLinksOut: number;
  /** Ressources http(s) absolues, sans doublon, 200 par liste au plus. */
  resources: { css: string[]; js: string[]; images: string[] };
};

// ───────────── Décodage ─────────────

const SNIFF_BYTES = 2048;

function safeDecoder(label: string | null): TextDecoder {
  if (label) {
    try {
      return new TextDecoder(label);
    } catch {
      /* libellé inconnu : UTF-8 */
    }
  }
  return new TextDecoder("utf-8");
}

/**
 * Décode le corps d'une réponse HTML. Ordre : charset de l'en-tête Content-Type, puis `<meta charset>` ou
 * `<meta http-equiv=content-type>` dans les 2048 premiers octets, sinon UTF-8. Un libellé inconnu donne UTF-8 ;
 * ne lève jamais d'erreur. Un BOM UTF-8 est retiré.
 */
export function decodeHtml(body: Buffer, contentType: string | undefined): string {
  try {
    let label: string | null = null;
    const fromHeader = contentType ? /charset\s*=\s*["']?\s*([^\s;"']+)/i.exec(contentType) : null;
    if (fromHeader) label = fromHeader[1];
    if (!label) {
      if (body.length >= 2 && body[0] === 0xff && body[1] === 0xfe) label = "utf-16le";
      else if (body.length >= 2 && body[0] === 0xfe && body[1] === 0xff) label = "utf-16be";
    }
    if (!label) {
      const head = body.subarray(0, SNIFF_BYTES).toString("latin1");
      const m = /<meta[^>]+charset\s*=\s*["']?\s*([a-z0-9_:.-]+)/i.exec(head);
      // Une page qui se déclare en UTF-16 dans sa balise est lue en UTF-8 (comportement des navigateurs).
      if (m && !/^utf-?16/i.test(m[1])) label = m[1];
    }
    return safeDecoder(label).decode(body);
  } catch {
    try {
      return body.toString("utf8");
    } catch {
      return "";
    }
  }
}

// ───────────── Utilitaires ─────────────

const MAX_RESOURCES = 200;
const MAX_EXTERNAL_URL = 2000;
const ANCHOR_MAX = 120;
const ANCHOR_BUFFER_MAX = 600;

/** Éléments dont le contenu n'est pas du texte visible de la page. */
const TEXT_SKIP_TAGS = new Set(["script", "style", "noscript", "template", "svg", "nav", "footer", "aside", "head"]);

/** Éléments « en ligne » : ils ne séparent pas les mots. Tous les autres insèrent une espace. */
const INLINE_TAGS = new Set([
  "a", "abbr", "b", "bdi", "bdo", "cite", "code", "em", "font", "i", "kbd", "label", "mark", "q", "s", "small", "span", "strong",
  "sub", "sup", "time", "u", "var",
]);

/** Directives X-Robots-Tag qui contiennent des « : » sans désigner un robot. */
const HEADER_DIRECTIVES_WITH_VALUE = new Set(["unavailable_after", "max-snippet", "max-image-preview", "max-video-preview"]);

const IGNORED_SCHEMES = /^(?:javascript|mailto|tel|sms|data):/i;
const WORD_RE = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;

function compact(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

function shortType(raw: string): string {
  const t = raw.trim();
  const i = Math.max(t.lastIndexOf("/"), t.lastIndexOf("#"), t.lastIndexOf(":"));
  return i >= 0 ? t.slice(i + 1) : t;
}

function relTokens(rel: string | undefined): string[] {
  return rel ? rel.toLowerCase().split(/\s+/).filter(Boolean) : [];
}

function truncateChars(s: string, max: number): string {
  if (s.length <= max) return s;
  return Array.from(s).slice(0, max).join("");
}

/** Types d'un bloc JSON-LD : collecte récursive des `@type` (chaîne ou tableau), y compris dans `@graph` et les objets imbriqués. */
function collectTypes(value: unknown, add: (t: string) => void): void {
  const pile: unknown[] = [value];
  let garde = 0;
  while (pile.length > 0 && garde++ < 200_000) {
    const v = pile.pop();
    if (Array.isArray(v)) {
      for (let i = v.length - 1; i >= 0; i--) pile.push(v[i]);
    } else if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      const t = o["@type"];
      if (typeof t === "string") add(shortType(t));
      else if (Array.isArray(t)) for (const x of t) if (typeof x === "string") add(shortType(x));
      const keys = Object.keys(o);
      for (let i = keys.length - 1; i >= 0; i--) {
        const x = o[keys[i]];
        if (x && typeof x === "object") pile.push(x);
      }
    }
  }
}

/** Analyse X-Robots-Tag : retient les directives sans préfixe de robot ou pour googlebot / mission-control-audit. */
function headerDirectives(value: string): string[] {
  const out: string[] = [];
  let applies = true;
  for (const part of value.split(",")) {
    let directive = part.trim();
    const m = /^([a-z0-9_-]+)\s*:\s*(.*)$/.exec(directive);
    if (m && !HEADER_DIRECTIVES_WITH_VALUE.has(m[1])) {
      applies = m[1] === "googlebot" || m[1] === "mission-control-audit" || m[1] === "missioncontrolaudit";
      directive = m[2].trim();
    }
    if (applies && directive) out.push(directive);
  }
  return out;
}

// ───────────── Extraction ─────────────

type OpenAnchor = { href: string; nofollow: boolean; text: string; alt: string | null };

function emptyResult(): ExtractedHtml {
  return {
    title: null, titleLength: null, metaDescription: null, metaDescriptionLength: null, h1: null, h1Count: 0, canonical: null,
    robotsMeta: null, xRobotsTag: null, noindex: false, nofollowAll: false, hreflang: [], lang: null, imagesCount: 0,
    imagesWithoutAlt: 0, schemaTypes: [], schemaInvalidCount: 0, schemaItems: { v: 1, items: [], truncated: false }, mixedContentCount: 0, wordCount: null, contentHash: null,
    simhash: null, securityHeaders: { hsts: false, csp: false, xContentTypeOptions: false, xFrameOptions: false, referrerPolicy: false },
    imagesLegacyFormat: 0, imagesWithoutSize: 0,
    links: [], internalLinksOut: 0, externalLinksOut: 0, resources: { css: [], js: [], images: [] },
  };
}

/**
 * Extrait d'une page HTML tout ce dont les contrôles de l'audit ont besoin. Ne lève jamais : sur un document inutilisable,
 * renvoie des valeurs vides. Remarque : `<base href>` s'applique aux éléments qui le suivent (il est normalement dans `<head>`).
 */
export function extractHtml(input: ExtractHtmlInput): ExtractedHtml {
  const { html, pageUrl, headers } = input;
  const safeNormalize = (raw: string, base?: string): string | null => {
    try {
      return input.normalize(raw, base);
    } catch {
      return null;
    }
  };
  const safeInScope = (url: string): boolean => {
    try {
      return input.inScope(url);
    } catch {
      return false;
    }
  };

  const res = emptyResult();
  let baseUrl = pageUrl;
  let baseSeen = false;
  const pageIsHttps = /^https:/i.test(pageUrl);

  // En-tête X-Robots-Tag
  const xr = (headers["x-robots-tag"] ?? "").trim().toLowerCase();
  res.xRobotsTag = xr || null;
  let noindex = false;
  let nofollowAll = false;
  if (xr) {
    for (const d of headerDirectives(xr)) {
      if (d === "noindex" || d === "none") noindex = true;
      if (d === "nofollow" || d === "none") nofollowAll = true;
    }
  }

  const resolve = (raw: string): URL | null => {
    try {
      return new URL(raw, baseUrl);
    } catch {
      return null;
    }
  };

  // État du flux
  const skipStack: boolean[] = [];
  let skipCount = 0;
  let svgDepth = 0;
  let hasBody = false;
  const textParts: string[] = [];

  let titleState: 0 | 1 | 2 = 0; // 0 : pas vu, 1 : en cours, 2 : fini
  let titleBuf = "";
  let h1Depth = 0;
  let h1Buf = "";
  let descSeen = false;
  const robotsContents: string[] = [];
  let canonicalSeen = false;
  let htmlSeen = false;
  const hreflangSeen = new Set<string>();
  let ldBuf: string | null = null;
  const schemaSet = new Set<string>();
  const addType = (t: string): void => {
    if (t) schemaSet.add(t);
  };
  // Données structurées : un échec du collecteur le désactive sans toucher au reste de l'extraction.
  const collector = createStructuredCollector({ onType: addType });
  let collectorOk = true;
  // Mesures d'images isolées : une exception rend CETTE mesure nulle, sans faire échouer la page.
  let sizeCount = 0;
  let sizeOk = true;
  let legacyCount = 0;
  let legacyOk = true;
  const metaCsp: string[] = [];
  const metaReferrer: string[] = [];
  let pictureDepth = 0;
  let pictureSources: PictureSource[] = [];
  let anchor: OpenAnchor | null = null;
  const linkMap = new Map<string, ExtractedLink>();
  const cssSet = new Set<string>();
  const jsSet = new Set<string>();
  const imgSet = new Set<string>();

  const addResource = (set: Set<string>, raw: string | undefined): void => {
    if (!raw || set.size >= MAX_RESOURCES) return;
    const u = resolve(raw.trim());
    if (u && (u.protocol === "http:" || u.protocol === "https:")) set.add(u.href);
  };
  const checkMixed = (raw: string | undefined): void => {
    if (!pageIsHttps || !raw) return;
    const u = resolve(raw.trim());
    if (u && u.protocol === "http:") res.mixedContentCount++;
  };

  const addLink = (rawHref: string, nofollow: boolean, anchorText: string | null): void => {
    const href = rawHref.trim();
    if (!href || href.startsWith("#")) return;
    // Les caractères de contrôle ne trompent pas le test de schéma (« java\tscript: »).
    if (IGNORED_SCHEMES.test(href.replace(/[\u0000- ]/g, ""))) return;
    const u = resolve(href);
    if (!u || (u.protocol !== "http:" && u.protocol !== "https:")) return;
    u.hash = "";
    const abs = u.href;
    const internal = safeInScope(abs);
    const toUrl = internal ? safeNormalize(abs) : abs.length <= MAX_EXTERNAL_URL ? abs : null;
    if (!toUrl) return;
    const existing = linkMap.get(toUrl);
    if (existing) {
      existing.nofollow = existing.nofollow && nofollow;
      if (existing.anchor === null && anchorText) existing.anchor = anchorText;
    } else {
      linkMap.set(toUrl, { toUrl, isInternal: internal, nofollow, anchor: anchorText });
    }
  };

  const finishAnchor = (): void => {
    if (!anchor) return;
    const a = anchor;
    anchor = null;
    const text = compact(a.text);
    const altText = a.alt ? compact(a.alt) : "";
    const label = text ? truncateChars(text, ANCHOR_MAX) : altText ? truncateChars(altText, ANCHOR_MAX) : null;
    addLink(a.href, a.nofollow, label);
  };

  const parser = new Parser(
    {
      onopentag(name, attribs) {
        const skip =
          TEXT_SKIP_TAGS.has(name) || (attribs.role !== undefined && relTokens(attribs.role).includes("navigation"));
        skipStack.push(skip);
        if (skip) skipCount++;
        if (!INLINE_TAGS.has(name)) textParts.push(" ");
        if (attribs.itemtype) for (const t of attribs.itemtype.split(/\s+/)) addType(shortType(t));
        if (collectorOk) {
          try {
            collector.openTag(name, attribs);
          } catch {
            collectorOk = false;
          }
        }

        switch (name) {
          case "html":
            if (!htmlSeen) {
              htmlSeen = true;
              const l = (attribs.lang ?? "").trim();
              res.lang = l || null;
            }
            break;
          case "body":
            hasBody = true;
            break;
          case "svg":
            svgDepth++;
            break;
          case "title":
            if (titleState === 0 && svgDepth === 0) {
              titleState = 1;
              titleBuf = "";
            }
            break;
          case "h1":
            if (h1Depth === 0) h1Buf = "";
            h1Depth++;
            break;
          case "base":
            if (!baseSeen && attribs.href) {
              const u = resolve(attribs.href.trim());
              if (u && (u.protocol === "http:" || u.protocol === "https:")) {
                baseUrl = u.href;
                baseSeen = true;
              }
            }
            break;
          case "meta": {
            const metaName = (attribs.name ?? "").trim().toLowerCase();
            const content = attribs.content ?? "";
            if ((attribs["http-equiv"] ?? "").trim().toLowerCase() === "content-security-policy") metaCsp.push(content);
            if (metaName === "referrer") metaReferrer.push(content);
            if (metaName === "description" && !descSeen) {
              descSeen = true;
              const d = compact(content);
              res.metaDescription = d || null;
              res.metaDescriptionLength = d ? d.length : null;
            } else if (metaName === "robots" || metaName === "googlebot") {
              const c = content.trim().toLowerCase();
              if (c) {
                robotsContents.push(c);
                for (const tok of c.split(",")) {
                  const t = tok.trim();
                  if (t === "noindex" || t === "none") noindex = true;
                  if (t === "nofollow" || t === "none") nofollowAll = true;
                }
              }
            }
            break;
          }
          case "link": {
            const rel = relTokens(attribs.rel);
            const href = attribs.href;
            if (rel.includes("stylesheet")) {
              addResource(cssSet, href);
              checkMixed(href);
            }
            if (href !== undefined && rel.includes("canonical") && !canonicalSeen) {
              canonicalSeen = true;
              if (href.trim()) res.canonical = safeNormalize(href.trim(), baseUrl);
            }
            if (href !== undefined && rel.includes("alternate") && attribs.hreflang && attribs.hreflang.trim() && href.trim()) {
              const url = safeNormalize(href.trim(), baseUrl);
              if (url) {
                const lang = attribs.hreflang.trim();
                const key = `${lang}\u0000${url}`;
                if (!hreflangSeen.has(key)) {
                  hreflangSeen.add(key);
                  res.hreflang.push({ lang, url });
                }
              }
            }
            break;
          }
          case "script":
            addResource(jsSet, attribs.src);
            checkMixed(attribs.src);
            if ((attribs.type ?? "").split(";")[0].trim().toLowerCase() === "application/ld+json") ldBuf = "";
            break;
          case "img":
            res.imagesCount++;
            if (!Object.prototype.hasOwnProperty.call(attribs, "alt")) res.imagesWithoutAlt++;
            try {
              if (!(attribs.width ?? "").trim() || !(attribs.height ?? "").trim()) sizeCount++;
            } catch {
              sizeOk = false;
            }
            try {
              if (
                classifyImage({
                  src: attribs.src,
                  srcset: attribs.srcset,
                  dataSrc: attribs["data-src"],
                  dataSrcset: attribs["data-srcset"],
                  sources: pictureDepth > 0 ? pictureSources : undefined,
                }) === "legacy"
              ) {
                legacyCount++;
              }
            } catch {
              legacyOk = false;
            }
            addResource(imgSet, attribs.src);
            checkMixed(attribs.src);
            if (anchor && anchor.alt === null && attribs.alt && attribs.alt.trim()) anchor.alt = attribs.alt;
            break;
          case "picture":
            if (pictureDepth === 0) pictureSources = [];
            pictureDepth++;
            break;
          case "source":
            if (pictureDepth > 0) pictureSources.push({ type: attribs.type, srcset: attribs.srcset });
            checkMixed(attribs.src);
            break;
          case "iframe":
          case "audio":
          case "video":
          case "embed":
            checkMixed(attribs.src);
            break;
          case "object":
            checkMixed(attribs.data);
            break;
          case "a":
            finishAnchor();
            if (attribs.href !== undefined) {
              anchor = { href: attribs.href, nofollow: relTokens(attribs.rel).includes("nofollow"), text: "", alt: null };
            }
            break;
          case "area":
            if (attribs.href !== undefined) {
              const a = compact(attribs.alt ?? "");
              addLink(attribs.href, relTokens(attribs.rel).includes("nofollow"), a ? truncateChars(a, ANCHOR_MAX) : null);
            }
            break;
          default:
            break;
        }
      },

      ontext(data) {
        if (collectorOk) {
          try {
            collector.text(data);
          } catch {
            collectorOk = false;
          }
        }
        if (titleState === 1) titleBuf += data;
        if (h1Depth > 0) h1Buf += data;
        if (ldBuf !== null) ldBuf += data;
        if (anchor && anchor.text.length < ANCHOR_BUFFER_MAX) anchor.text += data;
        if (skipCount === 0) textParts.push(data);
      },

      onclosetag(name) {
        if (collectorOk) {
          try {
            collector.closeTag(name);
          } catch {
            collectorOk = false;
          }
        }
        const skip = skipStack.pop();
        if (skip) skipCount--;
        if (!INLINE_TAGS.has(name)) textParts.push(" ");
        switch (name) {
          case "svg":
            if (svgDepth > 0) svgDepth--;
            break;
          case "picture":
            if (pictureDepth > 0) {
              pictureDepth--;
              if (pictureDepth === 0) pictureSources = [];
            }
            break;
          case "title":
            if (titleState === 1) {
              titleState = 2;
              const t = compact(titleBuf);
              res.title = t || null;
              res.titleLength = t ? t.length : null;
            }
            break;
          case "h1":
            if (h1Depth > 0) {
              h1Depth--;
              if (h1Depth === 0) {
                const t = compact(h1Buf);
                if (t) {
                  res.h1Count++;
                  if (res.h1 === null) res.h1 = t;
                }
              }
            }
            break;
          case "script":
            if (ldBuf !== null) {
              const raw = ldBuf.replace(/^﻿/, "").trim();
              ldBuf = null;
              let parsed: unknown;
              let ok = false;
              try {
                parsed = JSON.parse(raw);
                collectTypes(parsed, addType);
                ok = true;
              } catch {
                res.schemaInvalidCount++;
              }
              if (ok && collectorOk) {
                try {
                  collector.addJsonLd(parsed);
                } catch {
                  collectorOk = false;
                }
              }
            }
            break;
          case "a":
            finishAnchor();
            break;
          default:
            break;
        }
      },
    },
    { decodeEntities: true },
  );

  try {
    parser.write(html);
    parser.end();
  } catch {
    // Document inexploitable : on garde ce qui a déjà été lu.
  }
  try {
    finishAnchor();
    if (ldBuf !== null) res.schemaInvalidCount++;
  } catch {
    /* sans effet */
  }

  if (collectorOk) {
    try {
      res.schemaItems = collector.finish();
    } catch {
      /* document vide */
    }
  }

  res.robotsMeta = robotsContents.length > 0 ? robotsContents.join(", ") : null;
  res.noindex = noindex;
  res.nofollowAll = nofollowAll;
  res.schemaTypes = [...schemaSet];
  res.links = [...linkMap.values()];
  for (const l of res.links) {
    if (l.isInternal) res.internalLinksOut++;
    else res.externalLinksOut++;
  }
  res.imagesWithoutSize = sizeOk ? sizeCount : null;
  res.imagesLegacyFormat = legacyOk ? legacyCount : null;
  try {
    res.securityHeaders = securityHeadersFrom(headers, { csp: metaCsp, referrer: metaReferrer });
  } catch {
    res.securityHeaders = null;
  }
  res.resources = { css: [...cssSet], js: [...jsSet], images: [...imgSet] };

  // Texte visible : mots et empreinte
  try {
    const text = compact(textParts.join("")).toLowerCase();
    if (text) {
      let n = 0;
      WORD_RE.lastIndex = 0;
      while (WORD_RE.exec(text) !== null) n++;
      res.wordCount = n;
      res.contentHash = createHash("sha1").update(text).digest("hex");
      try {
        res.simhash = computeSimhash(text);
      } catch {
        res.simhash = null;
      }
    } else {
      res.wordCount = hasBody ? 0 : null;
    }
  } catch {
    /* valeurs vides */
  }
  return res;
}
