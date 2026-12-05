/**
 * Mesures pures du robot d'audit : en-têtes de sécurité d'une page et classement du format d'une image.
 * Aucune dépendance, aucun réseau : testées dans crawl-html.test.ts.
 */
import type { SecurityHeadersFacts } from "./types";

/** Balises meta lues dans le HTML (contenus bruts, éventuellement vides). */
export type SecurityMetas = {
  /** `<meta http-equiv="Content-Security-Policy" content="…">` : contenus. */
  csp: string[];
  /** `<meta name="referrer" content="…">` : contenus. */
  referrer: string[];
};

const nonEmpty = (v: string | undefined): boolean => typeof v === "string" && v.trim() !== "";

/**
 * En-têtes de sécurité d'une page. `headers` : clés en minuscules. Content-Security-Policy-Report-Only ne compte pas ;
 * `frame-ancestors` n'est pris en compte que dans l'en-tête CSP (les navigateurs l'ignorent dans la balise meta).
 */
export function securityHeadersFrom(headers: Record<string, string>, metas: SecurityMetas): SecurityHeadersFacts {
  const cspHeader = headers["content-security-policy"];
  return {
    hsts: nonEmpty(headers["strict-transport-security"]),
    csp: nonEmpty(cspHeader) || metas.csp.some((c) => c.trim() !== ""),
    xContentTypeOptions: /nosniff/i.test(headers["x-content-type-options"] ?? ""),
    xFrameOptions: nonEmpty(headers["x-frame-options"]) || (nonEmpty(cspHeader) && /(?:^|[\s;,])frame-ancestors(?=[\s;,]|$)/i.test(cspHeader as string)),
    referrerPolicy: nonEmpty(headers["referrer-policy"]) || metas.referrer.some((c) => c.trim() !== ""),
  };
}

export type ImageFormat = "modern" | "legacy" | "unknown";

const MODERN_EXT = new Set(["webp", "avif", "svg"]);
const LEGACY_EXT = new Set(["jpg", "jpeg", "png", "gif", "bmp", "tif", "tiff"]);

/** Format d'une seule adresse d'image. */
function formatOfUrl(raw: string): ImageFormat {
  const u = raw.trim();
  if (!u || /^data:/i.test(u)) return "unknown";
  const hashAt = u.indexOf("#");
  const noHash = hashAt >= 0 ? u.slice(0, hashAt) : u;
  const q = noHash.indexOf("?");
  const path = q >= 0 ? noHash.slice(0, q) : noHash;
  const query = q >= 0 ? noHash.slice(q + 1) : "";
  for (const pair of query.split("&")) {
    const eq = pair.indexOf("=");
    if (eq < 0) continue;
    const key = pair.slice(0, eq).toLowerCase();
    const val = pair.slice(eq + 1).toLowerCase();
    if ((key === "fm" || key === "format" || key === "output") && (val === "webp" || val === "avif")) return "modern";
  }
  const last = path.slice(path.lastIndexOf("/") + 1);
  const dot = last.lastIndexOf(".");
  if (dot < 0) return "unknown";
  const ext = last.slice(dot + 1).toLowerCase();
  if (MODERN_EXT.has(ext)) return "modern";
  if (LEGACY_EXT.has(ext)) return "legacy";
  return "unknown";
}

/** Adresses d'un `srcset` (une par candidat, descripteur de largeur/densité ignoré). Les URL `data:` (virgules internes) sont gardées entières. */
export function srcsetUrls(srcset: string | undefined): string[] {
  if (!srcset) return [];
  const out: string[] = [];
  let rest = srcset.trim();
  while (rest) {
    rest = rest.replace(/^[\s,]+/, "");
    if (!rest) break;
    const m = /^(\S+)/.exec(rest);
    if (!m) break;
    let url = m[1];
    rest = rest.slice(url.length);
    if (/^data:/i.test(url)) {
      // Une URL data: contient des virgules : on la saute jusqu'à la prochaine virgule suivie d'une espace.
      const cut = /,\s/.exec(rest);
      rest = cut ? rest.slice(cut.index + 1) : "";
      out.push(url);
      continue;
    }
    url = url.replace(/,+$/, "");
    out.push(url);
    // Saute le descripteur éventuel (jusqu'à la prochaine virgule).
    const comma = rest.indexOf(",");
    rest = comma >= 0 ? rest.slice(comma + 1) : "";
  }
  return out;
}

/** Une `<source>` d'un `<picture>` : `type` et `srcset`. */
export type PictureSource = { type?: string; srcset?: string };

/** Attributs utiles d'une `<img>`. */
export type ImageFacts = { src?: string; srcset?: string; dataSrc?: string; dataSrcset?: string; sources?: PictureSource[] };

/**
 * Classe une image : « modern » si un candidat est WebP/AVIF/SVG, « legacy » si aucun candidat moderne et au moins un
 * candidat JPEG/PNG/GIF/BMP/TIFF, sinon « unknown » (non comptée : on ne signale pas ce qu'on ne sait pas lire).
 */
export function classifyImage(img: ImageFacts): ImageFormat {
  const candidates: string[] = [];
  if (img.src) candidates.push(img.src);
  if (img.dataSrc) candidates.push(img.dataSrc);
  candidates.push(...srcsetUrls(img.srcset), ...srcsetUrls(img.dataSrcset));
  let modern = false;
  for (const s of img.sources ?? []) {
    const t = (s.type ?? "").split(";")[0].trim().toLowerCase();
    if (t === "image/webp" || t === "image/avif" || t === "image/svg+xml") modern = true;
    candidates.push(...srcsetUrls(s.srcset));
  }
  let legacy = false;
  for (const c of candidates) {
    const f = formatOfUrl(c);
    if (f === "modern") modern = true;
    else if (f === "legacy") legacy = true;
  }
  return modern ? "modern" : legacy ? "legacy" : "unknown";
}
