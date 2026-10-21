/**
 * Choix des pages à mesurer avec PageSpeed Insights (lot « vitesse »).
 *
 * - L'accueil du site est TOUJOURS la première page.
 * - Réglages `SiteAuditSettings.speedPages` renseignés : accueil + ces pages (normalisées, du domaine du site, sans doublon).
 * - Sinon : accueil + les pages les plus visitées sur les 28 derniers jours (agrégat `GscPageDay` : clics, puis impressions,
 *   puis ordre alphabétique), restreintes à la portée du site, sans fichiers (PDF, images, feuilles de style…).
 * - Au plus MAX_SPEED_PAGES pages hors accueil : 21 URL au total.
 *
 * Hypothèse : l'accueil est mesuré en « https » (`Site.domain` n'enregistre ni protocole ni « www. »).
 */
import { Prisma } from "@/generated/prisma/client";
import { MAX_SPEED_PAGES } from "../audit/types-settings";
import { safeHttpUrl } from "../safe-url";
import { gscPageScopeSql, matchesGscPage, pageScopeRule } from "../scope-filter";
import type { SiteScope } from "../types";

/** Fenêtre de popularité retenue pour le repli Search Console, en jours. */
const GSC_WINDOW_DAYS = 28;
/** Lignes lues au plus dans l'agrégat : de la marge pour les pages écartées (fichiers, doublons, hors portée). */
const GSC_MAX_ROWS = 2000;

/** Extensions de fichiers qui ne sont pas des pages HTML. */
const NON_HTML_EXTENSION =
  /\.(?:pdf|jpe?g|png|gif|webp|avif|svg|ico|bmp|tiff?|css|js|mjs|json|xml|txt|csv|zip|gz|tgz|rar|7z|tar|docx?|xlsx?|pptx?|mp3|mp4|webm|avi|mov|wav|woff2?|ttf|otf|eot|map|rss|atom)$/i;

/**
 * URL absolue http(s) normalisée : fragment supprimé, hôte en minuscules, port par défaut retiré (le moteur d'URL s'en charge),
 * chemin et requête gardés tels quels. null si l'adresse est invalide.
 */
export function normalizeSpeedUrl(raw: string): string | null {
  const safe = safeHttpUrl(raw);
  if (!safe) return null;
  try {
    const url = new URL(safe);
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

/** Clé de comparaison pour les doublons : URL normalisée, barre finale du chemin ignorée (sauf la racine). */
export function speedUrlKey(url: string): string {
  const normalized = normalizeSpeedUrl(url);
  if (!normalized) return url;
  const u = new URL(normalized);
  const path = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, "") || "/" : u.pathname;
  return `${u.protocol}//${u.host}${path}${u.search}`;
}

const bareHost = (domain: string) => domain.trim().toLowerCase().replace(/^www\./, "").replace(/\.$/, "");

/** L'hôte de l'URL est-il le domaine du site, son « www. » ou l'un de ses sous-domaines ? (« exemple.com.evil.org » : non.) */
export function isSpeedUrlOnDomain(url: string, domain: string): boolean {
  const normalized = normalizeSpeedUrl(url);
  const d = bareHost(domain);
  if (!normalized || !d) return false;
  const host = new URL(normalized).hostname.replace(/\.$/, "");
  return host === d || host.endsWith(`.${d}`);
}

/**
 * URL de l'accueil du site :
 * DOMAIN « https://domaine/ » ; SUBDOMAIN l'hôte suivi ; SUBFOLDER « https://hôte/chemin » ; URL l'URL suivie elle-même.
 * (`scopeValue` vaut : le domaine, le sous-domaine, « hôte/chemin », ou l'URL complète.)
 * Schéma : celui de `scopeValue` s'il en porte un (http:// ou https://), pour toutes les portées ; sinon « https », comme le module
 * existant (`seo-audits.ts` : `https://${site.domain}/`), car `Site.domain` n'enregistre ni protocole ni « www. ».
 */
export function homeUrl(site: { domain: string; scope: string; scopeValue: string }): string {
  const value = site.scopeValue.trim();
  const fallback = `https://${bareHost(site.domain)}/`;
  const withScheme = /^https?:\/\//i.test(value) ? value : `https://${value}`;
  let candidate = fallback;
  if (value && site.scope === "URL") candidate = withScheme;
  else if (value && (site.scope === "SUBDOMAIN" || site.scope === "SUBFOLDER")) candidate = withScheme;
  else if (/^https?:\/\//i.test(value)) candidate = `${value.match(/^https?:\/\/[^/?#]+/i)?.[0] ?? ""}/`;
  return normalizeSpeedUrl(candidate) ?? normalizeSpeedUrl(fallback) ?? fallback;
}

/** Réglages décodés de façon sûre : tableau de chaînes, vide si le JSON est invalide. */
function parseSpeedPages(json: string | null | undefined): string[] {
  if (!json) return [];
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

/** Page HTML « évidente » : le chemin ne se termine pas par une extension de fichier connue. */
function looksLikeHtmlPage(url: string): boolean {
  return !NON_HTML_EXTENSION.test(new URL(url).pathname);
}

/** Date AAAA-MM-JJ (UTC) il y a `days` jours. */
function dayStringBefore(now: Date, days: number): string {
  return new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
}

/** Liste ordonnée d'URL absolues sans doublon, accueil en premier ; tableau vide si le site est inconnu. 21 URL au plus. */
export async function chooseSpeedPages(siteId: string, opts?: { now?: Date }): Promise<string[]> {
  const { prisma } = await import("@/lib/db");
  const site = await prisma.site.findUnique({
    where: { id: siteId },
    select: { domain: true, scope: true, scopeValue: true, auditSettings: { select: { speedPages: true } } },
  });
  if (!site) return [];

  const home = homeUrl(site);
  const seen = new Set<string>([speedUrlKey(home)]);
  const pages: string[] = [];

  /** Ajoute la page si elle est valide, du domaine, acceptée par `extra` et nouvelle, tant que le plafond n'est pas atteint. */
  const add = (raw: string, extra?: (url: string) => boolean): void => {
    if (pages.length >= MAX_SPEED_PAGES) return;
    const url = normalizeSpeedUrl(raw);
    if (!url || !isSpeedUrlOnDomain(url, site.domain)) return;
    if (extra && !extra(url)) return;
    const key = speedUrlKey(url);
    if (seen.has(key)) return;
    seen.add(key);
    pages.push(url);
  };

  const chosen = parseSpeedPages(site.auditSettings?.speedPages);
  if (chosen.length > 0) {
    for (const raw of chosen) add(raw);
    return [home, ...pages];
  }

  const rule = pageScopeRule(site.scope as SiteScope, site.scopeValue);
  const since = dayStringBefore(opts?.now ?? new Date(), GSC_WINDOW_DAYS);
  const scopeSql = rule ? Prisma.sql`AND ${gscPageScopeSql(Prisma.sql`"page"`, rule)}` : Prisma.empty;
  const rows = await prisma.$queryRaw<{ page: string }[]>(Prisma.sql`
    SELECT "page" AS page
    FROM "GscPageDay"
    WHERE "siteId" = ${siteId} AND "date" >= ${since} ${scopeSql}
    GROUP BY "page"
    ORDER BY SUM("clicks") DESC, SUM("impressions") DESC, "page" ASC
    LIMIT ${GSC_MAX_ROWS}
  `);
  for (const row of rows) {
    add(row.page, (url) => looksLikeHtmlPage(url) && (!rule || matchesGscPage(row.page, rule)));
  }
  return [home, ...pages];
}

