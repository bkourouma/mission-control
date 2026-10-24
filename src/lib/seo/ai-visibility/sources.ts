import { normalizeDomain } from "../../dataforseo/domain";
import { MAX_SOURCES_STORED, MAX_SOURCE_TITLE_CHARS, MAX_SOURCE_URL_CHARS, type VisibilitySource } from "./types";

/** Citation brute renvoyée par un modèle (type structurel local, volontairement indépendant de src/lib/seo/ai). */
export interface RawCitation {
  url: string;
  title?: string | null;
}

const MAX_TEXT_CHARS = 50_000;
const MAX_CITATIONS_SCANNED = 200;

const TRACKING_PARAMS = new Set([
  "gclid",
  "fbclid",
  "msclkid",
  "dclid",
  "yclid",
  "mc_cid",
  "mc_eid",
  "ref",
  "ref_src",
  "srsltid",
  "igshid",
  "_hsenc",
  "_hsmi",
]);

/** Paramètres de suivi retirés des adresses. */
function isTrackingParam(name: string): boolean {
  const n = name.toLowerCase();
  return n.startsWith("utm_") || TRACKING_PARAMS.has(n);
}

/** Titre en texte brut : balises retirées, caractères de contrôle supprimés, espaces compactés, 160 caractères au plus. */
export function cleanTitle(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const s = raw
    .slice(0, 2000)
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/?[a-zA-Z!][^>]*>/g, " ")
    .replace(/[\u0000-\u001F\u007F-\u009F​-‏‪-‮⁦-⁩﻿]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!s) return null;
  if (s.length <= MAX_SOURCE_TITLE_CHARS) return s;
  return `${s.slice(0, MAX_SOURCE_TITLE_CHARS - 1).trimEnd()}…`;
}

/** Adresse http/https nettoyée (sans identifiants, fragment ni suivi) ; null si refusée. */
export function cleanUrl(raw: string | null | undefined): { url: string; host: string; key: string } | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_SOURCE_URL_CHARS * 4) return null;
  let u: URL;
  try {
    u = new URL(trimmed);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  u.username = "";
  u.password = "";
  u.hash = "";
  for (const name of [...u.searchParams.keys()]) {
    if (isTrackingParam(name)) u.searchParams.delete(name);
  }
  const host = normalizeDomain(u.hostname);
  if (!host || !host.includes(".")) return null;
  const url = u.toString();
  if (url.length > MAX_SOURCE_URL_CHARS) return null;
  const path = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, "") : "";
  const key = `${host}${path}${u.search}`;
  return { url, host, key };
}

/** Repli : adresses et liens markdown présents dans le texte, dans l'ordre d'apparition. */
function extractFromText(text: string): RawCitation[] {
  const out: RawCitation[] = [];
  const re = /\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]+)\)|https?:\/\/[^\s<>"'[\]()]+/g;
  const s = text.slice(0, MAX_TEXT_CHARS);
  let m: RegExpExecArray | null;
  while ((m = re.exec(s)) !== null && out.length < MAX_CITATIONS_SCANNED) {
    const rawUrl = m[2] ?? m[0];
    const url = rawUrl.replace(/[.,;:!?)\]}'"»”’]+$/u, "");
    out.push({ url, title: m[1] ?? null });
  }
  return out;
}

/**
 * Sources nettoyées d'une réponse : http/https seulement, sans identifiants, fragment ni paramètres de suivi,
 * dédoublonnées (la première gagne), `MAX_SOURCES_STORED` au plus, rang 1-based sur la liste finale.
 * Sans citation structurée, on se rabat sur les adresses trouvées dans le texte.
 */
export function buildSources(input: { citations: RawCitation[]; text?: string }): VisibilitySource[] {
  try {
    let list: RawCitation[] = Array.isArray(input.citations) ? input.citations.slice(0, MAX_CITATIONS_SCANNED) : [];
    if (list.length === 0 && typeof input.text === "string" && input.text) list = extractFromText(input.text);
    const seen = new Set<string>();
    const out: VisibilitySource[] = [];
    for (const c of list) {
      if (!c || typeof c !== "object") continue;
      const cleaned = cleanUrl(c.url);
      if (!cleaned || seen.has(cleaned.key)) continue;
      seen.add(cleaned.key);
      out.push({ url: cleaned.url, host: cleaned.host, title: cleanTitle(c.title), rank: out.length + 1 });
      if (out.length >= MAX_SOURCES_STORED) break;
    }
    return out;
  } catch {
    return [];
  }
}
