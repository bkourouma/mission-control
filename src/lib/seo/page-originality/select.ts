import { PAGE_MIN_WORDS } from "@/lib/seo/writing/page-reader";
import type { PageSelection, SelectedPage } from "./ports";
import { PAGE_SCAN_MAX_PAGES } from "./types";

export interface AuditPageRow {
  url: string;
  finalUrl: string | null;
  statusCode: number | null;
  indexable: boolean;
  title: string | null;
  wordCount: number | null;
  contentHash: string | null;
  inlinks: number;
  depth: number | null;
}

type SiteRef = { id: string; domain: string; scope: string; scopeValue: string };

function isHttp(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function selectFromAudit(rows: AuditPageRow[], max: number): SelectedPage[] {
  const eligible = rows.filter(
    (r) => r.statusCode === 200 && r.indexable && (r.wordCount ?? 0) >= PAGE_MIN_WORDS && isHttp(r.url),
  );
  eligible.sort((a, b) => {
    if (a.inlinks !== b.inlinks) return b.inlinks - a.inlinks;
    if (a.depth !== b.depth) {
      if (a.depth === null) return 1;
      if (b.depth === null) return -1;
      return a.depth - b.depth;
    }
    return cmpStr(a.url, b.url);
  });
  const pages: SelectedPage[] = [];
  const byHash = new Map<string, SelectedPage>();
  const seenUrls = new Set<string>();
  let total = 0;
  for (const r of eligible) {
    if (total >= max) break;
    if (seenUrls.has(r.url)) continue;
    seenUrls.add(r.url);
    const hash = r.contentHash && r.contentHash.length > 0 ? r.contentHash : null;
    const first = hash ? byHash.get(hash) : undefined;
    if (first) {
      first.twins.push({ url: r.url, title: r.title, wordCount: r.wordCount ?? 0 });
    } else {
      const page: SelectedPage = { url: r.url, title: r.title, wordCount: r.wordCount ?? 0, contentHash: hash, twins: [] };
      pages.push(page);
      if (hash) byHash.set(hash, page);
    }
    total++;
  }
  return pages;
}

export function selectFromSitemap(urls: Iterable<string>, max: number): SelectedPage[] {
  const out: SelectedPage[] = [];
  const seen = new Set<string>();
  for (const raw of urls) {
    if (out.length >= max) break;
    const url = raw.split("#")[0];
    if (!isHttp(url) || seen.has(url)) continue;
    seen.add(url);
    out.push({ url, title: null, wordCount: 0, contentHash: null, twins: [] });
  }
  return out;
}

export interface SelectionDeps {
  /** Pages du dernier audit réussi (null si aucun audit réussi). */
  loadAuditPages?: (siteId: string) => Promise<AuditPageRow[] | null>;
  /** Adresses du sitemap du site (chargement garde SSRF). */
  loadSitemapUrls?: (site: { id: string; domain: string; scope: string; scopeValue: string }) => Promise<string[]>;
}

async function defaultLoadAuditPages(siteId: string): Promise<AuditPageRow[] | null> {
  const { prisma } = await import("@/lib/db");
  const audit = await prisma.siteAudit.findFirst({
    where: { siteId, status: "SUCCESS", detailsPurgedAt: null },
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    select: { id: true },
  });
  if (!audit) return null;
  return prisma.auditPage.findMany({
    where: { auditId: audit.id, statusCode: 200, indexable: true, wordCount: { gte: PAGE_MIN_WORDS } },
    select: {
      url: true,
      finalUrl: true,
      statusCode: true,
      indexable: true,
      title: true,
      wordCount: true,
      contentHash: true,
      inlinks: true,
      depth: true,
    },
  });
}

async function defaultLoadSitemapUrls(site: SiteRef): Promise<string[]> {
  try {
    const [{ getEnv }, { buildUserAgent, createGuardedFetcher }, { loadSitemaps, sitemapCandidates }, { createScopeMatcher, createUrlNormalizer }] =
      await Promise.all([
        import("@/lib/env"),
        import("@/lib/seo/audit/fetch-guard"),
        import("@/lib/seo/audit/sitemap"),
        import("@/lib/seo/audit/crawl-url"),
      ]);
    let app = "http://localhost:3000";
    try {
      app = getEnv().APP_URL;
    } catch {
      /* repli */
    }
    // Aucun identifiant : lecture publique du sitemap seulement.
    const fetcher = createGuardedFetcher({ domain: site.domain, userAgent: buildUserAgent("DESKTOP", app) });
    const scope = createScopeMatcher({ id: site.id, domain: site.domain, scope: site.scope as never, scopeValue: site.scopeValue });
    const result = await loadSitemaps({
      fetcher,
      starts: sitemapCandidates(scope.originUrl, []),
      declared: [],
      normalize: createUrlNormalizer({ stripParams: [] }),
      inScope: scope.inScope,
      maxUrls: 500,
    });
    return [...result.urls];
  } catch {
    return [];
  }
}

export async function loadPageSelection(site: SiteRef, deps: SelectionDeps = {}): Promise<PageSelection> {
  const loadAudit = deps.loadAuditPages ?? defaultLoadAuditPages;
  const loadSitemap = deps.loadSitemapUrls ?? defaultLoadSitemapUrls;
  const rows = await loadAudit(site.id);
  if (rows && rows.length > 0) {
    const pages = selectFromAudit(rows, PAGE_SCAN_MAX_PAGES);
    if (pages.length > 0) return { origin: "audit", pages };
  }
  let urls: string[] = [];
  try {
    urls = await loadSitemap(site);
  } catch {
    urls = [];
  }
  return { origin: "sitemap", pages: selectFromSitemap(urls, PAGE_SCAN_MAX_PAGES) };
}
