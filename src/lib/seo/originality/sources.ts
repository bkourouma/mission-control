/**
 * Préparation (pure) des sources comparées au texte du document : pages concurrentes et autres textes du site.
 * Aucun réseau, aucune base.
 */
import type { SerpTopRow } from "@/lib/seo/writing/serp-top10";
import type { ReadPage } from "@/lib/seo/writing/page-reader";
import { countWords, htmlToText } from "@/lib/seo/writing/types";
import { MAX_SOURCES } from "./types";
import type { EngineSource, SiteTextRow } from "./ports";

export const SITE_DOC_MIN_WORDS = 80;
export const SITE_DOC_MAX = 25;
export const COMPETITOR_MAX = 10;
export const SOURCE_TEXT_MAX_CHARS = 60_000;
export const LABEL_MAX_CHARS = 200;

export type PreparedSource = Omit<EngineSource, "id">;

/** Hôte en minuscules, sans « www. » ; chaîne vide si illisible. */
function hostOf(urlOrHost: string): string {
  const raw = urlOrHost.trim();
  if (!raw) return "";
  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
    return new URL(withScheme).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** Vrai si l'hôte est le domaine du site ou l'un de ses sous-domaines. */
export function isOwnHost(urlOrHost: string, ownDomain: string): boolean {
  const host = hostOf(urlOrHost);
  const own = hostOf(ownDomain);
  if (!host || !own) return false;
  return host === own || host.endsWith(`.${own}`);
}

/** Adresse comparable : sans fragment ni slash final. */
function comparableUrl(url: string): string {
  return url.trim().replace(/#.*$/, "").replace(/\/+$/, "");
}

/** Retire des résultats SERP les pages du site et la page courante (`ownUrl`). */
export function excludeOwnRows(rows: SerpTopRow[], ownDomain: string, ownUrl?: string | null): SerpTopRow[] {
  const own = ownUrl ? comparableUrl(ownUrl) : null;
  return rows.filter((row) => {
    if (isOwnHost(row.url, ownDomain)) return false;
    if (own && comparableUrl(row.url) === own) return false;
    return true;
  });
}

function bound(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) : text;
}

/** Sources concurrentes : pages lues rattachées à leur position SERP, triées par position, 10 au plus. */
export function competitorSources(
  pages: ReadPage[],
  rows: SerpTopRow[],
  own: { ownDomain?: string; ownUrl?: string | null } = {},
): PreparedSource[] {
  const byUrl = new Map<string, SerpTopRow>();
  for (const row of rows) {
    const key = comparableUrl(row.url);
    if (!byUrl.has(key)) byUrl.set(key, row);
  }
  const prepared: PreparedSource[] = [];
  for (const page of pages) {
    if (!page.text || !page.text.trim()) continue;
    // Une redirection peut ramener sur le site lui-même : l'exclusion est ré-appliquée sur l'adresse finale.
    const landed = page.finalUrl || page.url;
    if (own.ownDomain && isOwnHost(landed, own.ownDomain)) continue;
    if (own.ownUrl && comparableUrl(landed) === comparableUrl(own.ownUrl)) continue;
    const row =
      byUrl.get(comparableUrl(page.url)) ?? (page.finalUrl ? byUrl.get(comparableUrl(page.finalUrl)) : undefined);
    const url = page.finalUrl || page.url;
    const label = page.title.trim() || row?.title.trim() || hostOf(url) || "Page concurrente";
    prepared.push({
      kind: "COMPETITOR",
      label: bound(label, LABEL_MAX_CHARS),
      url,
      documentId: null,
      position: row ? row.position : null,
      text: bound(page.text, SOURCE_TEXT_MAX_CHARS),
    });
  }
  // Tri stable : position croissante, sans position à la fin.
  prepared.sort((a, b) => {
    if (a.position === b.position) return 0;
    if (a.position === null) return 1;
    if (b.position === null) return -1;
    return a.position - b.position;
  });
  return prepared.slice(0, COMPETITOR_MAX);
}

/** Autres textes du site : HTML converti en texte, ≥ 80 mots, les plus récents d'abord, 25 au plus. */
export function siteSources(rows: SiteTextRow[]): PreparedSource[] {
  return rows
    .map((row) => ({ row, text: htmlToText(row.content) }))
    .filter(({ text }) => countWords(text) >= SITE_DOC_MIN_WORDS)
    .sort((a, b) => {
      const diff = b.row.updatedAt.getTime() - a.row.updatedAt.getTime();
      if (diff !== 0) return diff;
      return a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0;
    })
    .slice(0, SITE_DOC_MAX)
    .map(
      ({ row, text }): PreparedSource => ({
        kind: "SITE_DOCUMENT",
        label: bound(row.title.trim() || row.keyword.trim() || "Texte sans titre", LABEL_MAX_CHARS),
        url: null,
        documentId: row.id,
        position: null,
        text: bound(text, SOURCE_TEXT_MAX_CHARS),
      }),
    );
}

/** Concurrents d'abord, puis textes du site ; ids s1, s2… ; plafonds respectés. */
export function assembleSources(competitors: PreparedSource[], siteTexts: PreparedSource[]): EngineSource[] {
  return [...competitors.slice(0, COMPETITOR_MAX), ...siteTexts.slice(0, SITE_DOC_MAX)]
    .slice(0, MAX_SOURCES)
    .map((source, index) => ({ ...source, id: `s${index + 1}` }));
}
