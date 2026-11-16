/**
 * Logique pure du tableau des dix premiers résultats : mise en forme, liens sûrs et tri.
 */
import { DASH, formatCount } from "@/components/seo/ui/format";
import { isGoogleHost } from "@/lib/dataforseo/domain";
import { safeHttpUrl } from "@/lib/seo/safe-url";
import type { SerpOverviewRow } from "@/lib/seo/keywords-research/types";

export type SerpSortKey = "position" | "estimatedTraffic" | "keywordsCount";
export type SerpSortDirection = "asc" | "desc";
export interface SerpSort {
  key: SerpSortKey;
  direction: SerpSortDirection;
}

const isNum = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);

/** Nombre du tableau (trafic, mots-clés) ; inconnu → « — », jamais 0. */
export function formatSerpNumber(v: number | null): string {
  return isNum(v) ? formatCount(v) : DASH;
}

/** Position affichée ; inconnue → « — ». */
export function formatSerpPosition(v: number): string {
  return isNum(v) ? String(Math.round(v)) : DASH;
}

/** Adresse lisible : sans protocole ni « www. », sans barre finale. */
export function displayUrl(url: string): string {
  return url.replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/$/, "");
}

/** Domaine de la ligne : celui fourni (sauf google.com), sinon déduit d'une adresse http(s) valide (sauf google.com) ; sinon null. */
export function rowDomain(row: Pick<SerpOverviewRow, "domain" | "url">): string | null {
  const given = row.domain?.trim();
  if (given && !isGoogleHost(given)) return given;
  const safe = safeHttpUrl(row.url);
  if (!safe) return null;
  try {
    const host = new URL(safe).hostname.replace(/^www\./i, "");
    return isGoogleHost(host) ? null : host;
  } catch {
    return null;
  }
}

export interface SerpRowView {
  position: string;
  title: string | null;
  /** Lien http(s) sûr, nul sinon (l'adresse est alors affichée en texte sans lien). */
  href: string | null;
  /** Texte d'adresse à afficher (même sans lien), nul si aucune adresse. */
  urlText: string | null;
  domain: string | null;
  traffic: string;
  keywords: string;
}

export function buildSerpRowView(row: SerpOverviewRow): SerpRowView {
  const href = safeHttpUrl(row.url);
  const raw = typeof row.url === "string" ? row.url.trim() : "";
  const domain = rowDomain(row);
  const isGoogleRedirect = raw.includes("google.com/goto") || raw.includes("google.com/url");
  const fallbackUrl = domain && !isGoogleHost(domain) && domain.includes(".") ? `https://${domain}` : null;
  const effectiveHref = isGoogleRedirect && fallbackUrl ? fallbackUrl : href;

  let effectiveUrlText: string | null = null;
  if (isGoogleRedirect && fallbackUrl) {
    effectiveUrlText = displayUrl(fallbackUrl);
  } else if (href) {
    try {
      const parsedHost = new URL(href).hostname;
      effectiveUrlText = isGoogleHost(parsedHost) ? (domain ?? (row.title?.trim() || null)) : displayUrl(href);
    } catch {
      effectiveUrlText = displayUrl(href);
    }
  } else if (domain) {
    effectiveUrlText = domain;
  } else {
    effectiveUrlText = raw && !isGoogleHost(raw) ? raw : null;
  }

  return {
    position: formatSerpPosition(row.position),
    title: row.title?.trim() || null,
    href: effectiveHref,
    urlText: effectiveUrlText,
    domain,
    traffic: formatSerpNumber(row.estimatedTraffic),
    keywords: formatSerpNumber(row.keywordsCount),
  };
}

/** Tri d'une copie des lignes ; les valeurs inconnues sont toujours en fin de liste, quel que soit le sens. */
export function sortSerpRows(rows: readonly SerpOverviewRow[], key: SerpSortKey, direction: SerpSortDirection): SerpOverviewRow[] {
  const sign = direction === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const va = a[key];
    const vb = b[key];
    if (!isNum(va) && !isNum(vb)) return a.position - b.position;
    if (!isNum(va)) return 1;
    if (!isNum(vb)) return -1;
    return va === vb ? a.position - b.position : (va - vb) * sign;
  });
}

/** Tri suivant un clic sur un en-tête : même colonne = sens inversé ; nouvelle colonne = position croissante, chiffres décroissants. */
export function nextSort(current: SerpSort, key: SerpSortKey): SerpSort {
  if (current.key === key) return { key, direction: current.direction === "asc" ? "desc" : "asc" };
  return { key, direction: key === "position" ? "asc" : "desc" };
}
