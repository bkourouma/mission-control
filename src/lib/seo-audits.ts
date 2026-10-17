import { toRunDto } from "@/lib/claude-runs";
import { prisma } from "@/lib/db";
import { seoSearchData, type GscClient, type SeoSearchData } from "@/lib/gsc";
import { HttpError } from "@/lib/http";
import type { SiteInfo } from "@/lib/analytics";
import type { SearchRange } from "@/lib/search";
import {
  canonicalUrl,
  choosePages,
  extractFacts,
  isSiteUrl,
  keywordMoves,
  mainPages,
  pickMovers,
  robotsSitemaps,
  sitemapUrls,
  type DossierPage,
  type DossierTargets,
  type SeoDossier,
} from "@/lib/seo";
import { prepareTargets } from "@/lib/seo-keywords";
import { normalizeQuery } from "@/lib/serp";
import type { SerpFetch } from "@/lib/serper";
import type { RunDto, SiteRepoDto } from "@/lib/types";

/**
 * Agent SEO, côté serveur : préparation du dossier (Search Console + lecture des pages du site), dépôt de l'analyse
 * dans la file des runs (le relais du VPS la confie à Claude), liste des analyses d'un site, dépôt du code d'un site.
 */

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const PAGE_TIMEOUT_MS = 8_000;
const PAGE_MAX_BYTES = 2_000_000;
const MAX_REDIRECTS = 3;
const CONCURRENCY = 4;
const USER_AGENT = "Mozilla/5.0 (compatible; MissionControl-SEO/1.0; +https://dashboard.allianceconsultants.net)";
/** Taille maximale du dossier remis à Claude (il le lit par morceaux ; au-delà, le texte des pages est raccourci). */
const DOSSIER_MAX_CHARS = 400_000;

export interface FetchedPage {
  status: number;
  url: string;
  body: string;
  contentType: string;
}

/**
 * Lit une adresse DU SITE seulement : chaque redirection est suivie à la main et doit rester sur le même domaine
 * (le serveur ne va jamais lire une adresse quelconque, même si Search Console ou une redirection le lui suggère).
 */
export async function fetchSiteUrl(url: string, domain: string, fetchImpl: FetchLike = fetch): Promise<FetchedPage> {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!isSiteUrl(current, domain)) throw new Error(`adresse hors du site refusée (${current})`);
    const res = await fetchImpl(current, { redirect: "manual", headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml,application/xml,text/plain;q=0.9,*/*;q=0.5" }, signal: AbortSignal.timeout(PAGE_TIMEOUT_MS) });
    const location = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && location) {
      current = new URL(location, current).toString();
      continue;
    }
    const reader = res.body?.getReader();
    let size = 0;
    const chunks: Uint8Array[] = [];
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > PAGE_MAX_BYTES) {
          await reader.cancel();
          break;
        }
        chunks.push(value);
      }
    }
    const body = Buffer.concat(chunks).toString("utf8");
    return { status: res.status, url: current, body, contentType: res.headers.get("content-type") ?? "" };
  }
  throw new Error("trop de redirections");
}

/** Exécute `fn` sur chaque élément, `limit` à la fois. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

const describeError = (e: unknown) => {
  const err = e as { name?: string; message?: string; cause?: { code?: string } };
  if (err?.name === "TimeoutError" || err?.name === "AbortError") return "délai dépassé";
  return String(err?.cause?.code ?? err?.message ?? e).slice(0, 200);
};

/** Assemble le dossier : mots-clés qui bougent, pages concernées lues sur le site, robots.txt, sitemap, et les objectifs (1res pages Google). */
export async function buildDossier(site: SiteInfo, data: SeoSearchData, fetchImpl: FetchLike = fetch, now = new Date(), targets?: DossierTargets): Promise<SeoDossier> {
  const pages = mainPages(data.pairs);
  const previousPages = mainPages(data.pairsBefore);
  const moves = keywordMoves(data.queries, data.queriesBefore, pages);
  const movers = pickMovers(moves, data.queriesBefore, previousPages);
  const chosen = choosePages(movers, data.pages, site.domain);

  const pageTotals = new Map(data.pages.map((p) => [canonicalUrl(p.key), p]));
  const pageBefore = new Map(data.pagesBefore.map((p) => [canonicalUrl(p.key), p]));
  const strip = (t: { clicks: number; impressions: number; ctr: number; position: number } | undefined) => (t ? { clicks: t.clicks, impressions: t.impressions, ctr: t.ctr, position: t.position } : null);

  const dossierPages: DossierPage[] = await mapLimit(chosen, CONCURRENCY, async ({ url, reasons }) => {
    const key = canonicalUrl(url);
    const keywords = moves.filter((m) => m.page && canonicalUrl(m.page) === key).slice(0, 25);
    const base = { url, reasons, totals: strip(pageTotals.get(key)), prev: strip(pageBefore.get(key)), keywords };
    try {
      const res = await fetchSiteUrl(url, site.domain, fetchImpl);
      if (!/html/i.test(res.contentType)) return { ...base, facts: null, fetchError: `HTTP ${res.status}, contenu non HTML (${res.contentType || "type inconnu"})` };
      return { ...base, facts: extractFacts(res.body, res.url, res.status), fetchError: res.status >= 400 ? `HTTP ${res.status}` : null };
    } catch (e) {
      return { ...base, facts: null, fetchError: describeError(e) };
    }
  });

  // robots.txt et sitemap : à partir de l'origine de la page la plus affichée (ou du domaine).
  const origin = (() => {
    try {
      return new URL(data.pages[0]?.key ?? `https://${site.domain}/`).origin;
    } catch {
      return `https://${site.domain}`;
    }
  })();
  const robots: SeoDossier["robots"] = { status: null, text: null };
  try {
    const r = await fetchSiteUrl(`${origin}/robots.txt`, site.domain, fetchImpl);
    robots.status = r.status;
    robots.text = r.status < 400 ? r.body.slice(0, 4_000) : null;
  } catch (e) {
    robots.text = `illisible : ${describeError(e)}`;
  }
  const sitemap: SeoDossier["sitemap"] = { url: null, count: 0, urls: [] };
  for (const candidate of [...robotsSitemaps(robots.text ?? ""), `${origin}/sitemap.xml`]) {
    try {
      const r = await fetchSiteUrl(candidate, site.domain, fetchImpl);
      if (r.status >= 400) continue;
      const urls = sitemapUrls(r.body);
      if (!urls.length) continue;
      Object.assign(sitemap, { url: r.url, count: urls.length, urls: urls.slice(0, 300) });
      break;
    } catch {
      /* sitemap suivant */
    }
  }

  const dossier: SeoDossier = {
    site: { name: site.name, domain: site.domain, property: data.property },
    period: data.period,
    previousPeriod: data.previousPeriod,
    totals: data.totals,
    previous: data.previous,
    movers,
    keywords: [...moves].sort((a, b) => b.impressions - a.impressions).slice(0, 300),
    pages: dossierPages,
    robots,
    sitemap,
    ...(targets ? { targets: withSearchConsole(targets, moves) } : {}),
    generatedAt: now.toISOString(),
  };
  // Garde-fou de taille : on raccourcit le texte des pages plutôt que de perdre des données Search Console.
  for (let max = 4_000; JSON.stringify(dossier).length > DOSSIER_MAX_CHARS && max >= 500; max = Math.floor(max / 2)) {
    for (const p of dossier.pages) if (p.facts && p.facts.text.length > max) p.facts.text = `${p.facts.text.slice(0, max)}… [tronqué]`;
  }
  return dossier;
}

/** Rattache à chaque objectif ce qu'en dit Search Console sur la période (position moyenne, affichages, clics). */
function withSearchConsole(targets: DossierTargets, moves: { query: string; position: number; impressions: number; clicks: number }[]): DossierTargets {
  const byQuery = new Map(moves.map((m) => [normalizeQuery(m.query), m]));
  return {
    ...targets,
    tracked: targets.tracked.map((t) => {
      const m = byQuery.get(t.query);
      return { ...t, searchConsole: m ? { position: m.position, impressions: m.impressions, clicks: m.clicks } : null };
    }),
  };
}

// ─────────────────────────────────────────────────────────────
// Analyses d'un site
// ─────────────────────────────────────────────────────────────

export const AUDITS_LIST_SIZE = 10;
const runInclude = { project: { select: { name: true } } } as const;

/** Dépose une analyse SEO : le dossier est préparé maintenant (quelques secondes), Claude la prend dès que le relais est libre. */
export async function createAudit(gsc: GscClient, site: SiteInfo, range: SearchRange, fetchImpl: FetchLike = fetch, now = Date.now(), serp: SerpFetch | null = null): Promise<RunDto> {
  const pending = await prisma.claudeRun.findFirst({ where: { kind: "SEO_AUDIT", siteId: site.id, status: { in: ["QUEUED", "RUNNING"] } }, select: { id: true } });
  if (pending) throw new HttpError(409, "Une analyse de ce site est déjà en cours : attends qu'elle se termine (ou arrête-la).");

  const data = await seoSearchData(gsc, site.domain, range, now);
  if (!("property" in data)) throw new HttpError(400, data.status === "no-domain" ? "Ce site n'a pas de domaine dans Umami : impossible de le retrouver dans Search Console." : `Search Console ne connaît pas « ${site.domain} » pour ce compte : l'analyse a besoin de ses données.`);
  if (data.queries.length === 0) throw new HttpError(400, "Search Console n'a aucun mot-clé pour ce site sur la période : rien à analyser pour l'instant.");

  // 1res pages Google : les objectifs du site, puis les mots-clés de Search Console les plus affichés.
  const candidates = [...data.queries].sort((a, b) => b.impressions - a.impressions).map((q) => q.key);
  const targets = await prepareTargets(serp, site.id, site.domain, candidates, now);
  const dossier = await buildDossier(site, data, fetchImpl, new Date(now), targets);
  const run = await prisma.claudeRun.create({
    data: {
      kind: "SEO_AUDIT",
      siteId: site.id,
      siteDomain: site.domain,
      title: `Analyse SEO · ${site.domain}`,
      body: `Search Console du ${data.period.start} au ${data.period.end} comparé au ${data.previousPeriod.start} → ${data.previousPeriod.end} · ${dossier.keywords.length} mots-clés · ${dossier.pages.length} pages lues · objectifs : ${targets.tracked.length}/${targets.maxTracked} · 1res pages Google relevées : ${targets.serp.length}${targets.serpError ? " (relevé Google indisponible)" : ""}.`,
      dossier: JSON.stringify(dossier),
    },
    include: runInclude,
  });
  return toRunDto(run);
}

export async function listAudits(siteId: string): Promise<RunDto[]> {
  const runs = await prisma.claudeRun.findMany({ where: { kind: "SEO_AUDIT", siteId }, include: runInclude, orderBy: { createdAt: "desc" }, take: AUDITS_LIST_SIZE });
  return runs.map(toRunDto);
}

// ─────────────────────────────────────────────────────────────
// Dépôt du code d'un site (pour confier une recommandation à Claude)
// ─────────────────────────────────────────────────────────────

export async function getSiteRepo(siteId: string): Promise<SiteRepoDto> {
  const repos = await prisma.projectRepo.findMany({ include: { project: { select: { id: true, name: true } } }, orderBy: { fullName: "asc" } });
  const linked = repos.find((r) => r.siteId === siteId);
  return {
    linked: linked ? { id: linked.id, fullName: linked.fullName, projectId: linked.project.id, projectName: linked.project.name } : null,
    options: repos.map((r) => ({ id: r.id, fullName: r.fullName, projectName: r.project.name, siteId: r.siteId })),
  };
}

/** Relie (ou délie, repoId null) un site à un dépôt. Un dépôt ne contient le code que d'un seul site, et inversement. */
export async function setSiteRepo(siteId: string, repoId: string | null): Promise<SiteRepoDto> {
  await prisma.$transaction(async (tx) => {
    await tx.projectRepo.updateMany({ where: { siteId }, data: { siteId: null } });
    if (repoId) {
      const repo = await tx.projectRepo.findUnique({ where: { id: repoId } });
      if (!repo) throw new HttpError(404, "Dépôt introuvable.");
      if (repo.siteId && repo.siteId !== siteId) throw new HttpError(409, `Le dépôt ${repo.fullName} est déjà relié à un autre site.`);
      await tx.projectRepo.update({ where: { id: repoId }, data: { siteId } });
    }
  });
  return getSiteRepo(siteId);
}
