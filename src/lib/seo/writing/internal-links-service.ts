/**
 * Lecture de l'index des pages du site pour le maillage interne (`./internal-links`) : lecture seule, aucun appel externe.
 *
 * Source : le DERNIER audit réussi du site (`SiteAudit.status = SUCCESS`, le plus récent par date de début) dont le détail
 * n'est pas purgé (`detailsPurgedAt` nul). Un site sans audit réussi, ou dont les audits sont purgés, donne `no_audit`.
 *
 * Pages : seules les pages « lisibles » sont lues (code 2xx, indexable, non bloquée par robots.txt, sans erreur de lecture) ;
 * les autres ne servent jamais au maillage (voir `pageExclusionReason`, qui s'applique en plus : redirections, canonique,
 * type de contenu). L'index est BORNÉ à `MAX_INDEX_PAGES` (2 000) pages, les plus liées d'abord (`inlinks` décroissant, puis
 * adresse) ; `truncated` indique qu'il y en avait davantage.
 *
 * Mots-clés suivis : `SeoKeyword` du site (`seoSiteId`), statut TRACKED, dont `page` n'est pas vide. `page` est soit un
 * chemin commençant par « / », soit une adresse http(s) (voir `normalizePage` de site-keywords.ts) ; elle est ramenée à la
 * même clé que l'adresse de la page (`urlKey`, relatif résolu sur le domaine du site) et le mot-clé (`query`) enrichit
 * les termes de la page.
 */
import { prisma } from "@/lib/db";
import { urlKey, type LinkIndexPage } from "./internal-links";

/** Nombre maximal de pages de l'index. */
export const MAX_INDEX_PAGES = 2_000;
/** Nombre maximal de mots-clés rattachés à une page (les plus anciens d'abord). */
const MAX_KEYWORDS_PER_PAGE = 10;
/** Borne de lecture des mots-clés suivis rattachés à une page (mémoire et temps de requête) ; au-delà, les plus récents sont ignorés. */
export const MAX_TRACKED_KEYWORD_ROWS = 5_000;

export type SiteLinkIndex =
  | { status: "no_audit" }
  | {
      status: "ok";
      auditId: string;
      /** Fin de l'audit (ISO 8601), null s'il n'est pas renseigné. */
      auditFinishedAt: string | null;
      pages: LinkIndexPage[];
      /** Vrai si le site compte plus de `MAX_INDEX_PAGES` pages utilisables : l'index est tronqué. */
      truncated: boolean;
    };

/** Lit « [{ url, status }] » (colonne JSON `redirectChain`) ; une valeur illisible donne une liste vide. */
export function parseRedirectChain(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    const urls: string[] = [];
    for (const hop of value) {
      if (typeof hop === "string") urls.push(hop);
      else if (typeof hop === "object" && hop !== null && typeof (hop as { url?: unknown }).url === "string") urls.push((hop as { url: string }).url);
      else urls.push("");
    }
    return urls;
  } catch {
    return [];
  }
}

export async function loadSiteLinkIndex(siteId: string): Promise<SiteLinkIndex> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { domain: true } });
  if (!site) return { status: "no_audit" };
  const audit = await prisma.siteAudit.findFirst({
    where: { siteId, status: "SUCCESS", detailsPurgedAt: null },
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    select: { id: true, finishedAt: true },
  });
  if (!audit) return { status: "no_audit" };

  const rows = await prisma.auditPage.findMany({
    where: { auditId: audit.id, indexable: true, blockedByRobots: false, fetchError: null, statusCode: { gte: 200, lt: 300 } },
    orderBy: [{ inlinks: "desc" }, { url: "asc" }],
    take: MAX_INDEX_PAGES + 1,
    select: {
      url: true,
      finalUrl: true,
      title: true,
      h1: true,
      metaDescription: true,
      inlinks: true,
      linkRank: true,
      indexable: true,
      statusCode: true,
      redirectChain: true,
      canonical: true,
      fetchError: true,
      blockedByRobots: true,
      contentType: true,
    },
  });
  const truncated = rows.length > MAX_INDEX_PAGES;
  const kept = truncated ? rows.slice(0, MAX_INDEX_PAGES) : rows;

  const keywordRows = await prisma.seoKeyword.findMany({
    where: { seoSiteId: siteId, status: "TRACKED", page: { not: null } },
    orderBy: [{ createdAt: "asc" }, { query: "asc" }],
    select: { query: true, page: true },
    take: MAX_TRACKED_KEYWORD_ROWS,
  });
  const byPage = new Map<string, string[]>();
  for (const row of keywordRows) {
    const page = (row.page ?? "").trim();
    if (page === "" || row.query.trim() === "") continue;
    const key = urlKey(page, site.domain);
    if (key === null) continue;
    const list = byPage.get(key);
    if (!list) byPage.set(key, [row.query]);
    else if (list.length < MAX_KEYWORDS_PER_PAGE && !list.includes(row.query)) list.push(row.query);
  }

  const pages: LinkIndexPage[] = kept.map((row) => {
    const key = urlKey(row.url);
    return {
      url: row.url,
      finalUrl: row.finalUrl,
      title: row.title,
      h1: row.h1,
      metaDescription: row.metaDescription,
      inlinks: row.inlinks,
      linkRank: row.linkRank,
      indexable: row.indexable,
      statusCode: row.statusCode,
      redirectChain: parseRedirectChain(row.redirectChain),
      canonical: row.canonical,
      fetchError: row.fetchError,
      blockedByRobots: row.blockedByRobots,
      contentType: row.contentType,
      keywords: key !== null ? (byPage.get(key) ?? []) : [],
    };
  });
  return { status: "ok", auditId: audit.id, auditFinishedAt: audit.finishedAt ? audit.finishedAt.toISOString() : null, pages, truncated };
}
