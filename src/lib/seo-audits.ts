import { readReport, toRunDto } from "@/lib/claude-runs";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { seoSearchData, type GscClient, type SeoSearchData } from "@/lib/gsc";
import { HttpError } from "@/lib/http";
import type { SiteInfo } from "@/lib/analytics";
import { searchWindow, type SearchRange } from "@/lib/search";
import {
  canonicalUrl,
  choosePages,
  extractFacts,
  isSiteUrl,
  keywordMoves,
  mainPages,
  pickMovers,
  robotsSitemaps,
  sitemapPages,
  sitemapUrls,
  type DossierPage,
  type DossierTargets,
  type SeoDossier,
} from "@/lib/seo";
import { keywordSiteKey } from "@/lib/seo/site-keywords";
import { prepareTargets } from "@/lib/seo-keywords";
import { reportDay, SEO_REPORTS_DIR, SEO_REPORTS_README, seoReportFileName, seoReportMarkdown } from "@/lib/seo-markdown";
import { normalizeQuery } from "@/lib/serp";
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

/**
 * Assemble le dossier : mots-clés qui bougent, pages concernées lues sur le site, robots.txt, sitemap, et les objectifs (1res pages Google).
 * `noSearchConsole` (motif) : Search Console n'a rien → les pages lues sont l'accueil et les pages principales du sitemap.
 */
export async function buildDossier(site: SiteInfo, data: SeoSearchData, fetchImpl: FetchLike = fetch, now = new Date(), targets?: DossierTargets, noSearchConsole?: string): Promise<SeoDossier> {
  const pages = mainPages(data.pairs);
  const previousPages = mainPages(data.pairsBefore);
  const moves = keywordMoves(data.queries, data.queriesBefore, pages);
  const movers = pickMovers(moves, data.queriesBefore, previousPages);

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
  const chosen = noSearchConsole ? sitemapPages(sitemap.urls, origin, site.domain) : choosePages(movers, data.pages, site.domain);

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
    ...(noSearchConsole ? { searchConsole: { available: false as const, reason: noSearchConsole } } : {}),
    generatedAt: now.toISOString(),
  };
  // Garde-fou de taille : on raccourcit le texte des pages plutôt que de perdre des données Search Console.
  for (let max = 4_000; JSON.stringify(dossier).length > DOSSIER_MAX_CHARS && max >= 500; max = Math.floor(max / 2)) {
    for (const p of dossier.pages) if (p.facts && p.facts.text.length > max) p.facts.text = `${p.facts.text.slice(0, max)}… [tronqué]`;
  }
  return dossier;
}

/** Données Search Console vides (propriété absente) : mêmes périodes que d'habitude, aucun chiffre. */
function emptySearchData(range: SearchRange, now: number): SeoSearchData {
  const w = searchWindow(range, now);
  const zero = { clicks: 0, impressions: 0, ctr: 0, position: 0 };
  return { property: "", period: { start: w.start, end: w.end }, previousPeriod: { start: w.prevStart, end: w.prevEnd }, totals: zero, previous: zero, queries: [], queriesBefore: [], pages: [], pagesBefore: [], pairs: [], pairsBefore: [] };
}

/**
 * Rattache à chaque objectif ce qu'en dit Search Console sur la période (position moyenne, affichages, clics).
 * Search Console mesure le site entier, sans lieu : pour une requête suivie dans plusieurs lieux, ses chiffres ne vont qu'à UNE
 * ligne, celle du lieu du site (sans `place`), sinon la première de la liste (la plus importante) ; les autres lieux restent sans
 * chiffres, pour ne pas compter deux fois les mêmes affichages.
 */
export function withSearchConsole(targets: DossierTargets, moves: { query: string; position: number; impressions: number; clicks: number }[]): DossierTargets {
  const byQuery = new Map(moves.map((m) => [normalizeQuery(m.query), m]));
  const owner = new Map<string, number>();
  targets.tracked.forEach((t, i) => {
    const current = owner.get(t.query);
    if (current === undefined || (targets.tracked[current]!.place && !t.place)) owner.set(t.query, i);
  });
  return {
    ...targets,
    tracked: targets.tracked.map((t, i) => {
      const m = owner.get(t.query) === i ? byQuery.get(t.query) : undefined;
      return { ...t, searchConsole: m ? { position: m.position, impressions: m.impressions, clicks: m.clicks } : null };
    }),
  };
}

// ─────────────────────────────────────────────────────────────
// Analyses d'un site
// ─────────────────────────────────────────────────────────────

export const AUDITS_LIST_SIZE = 10;
const runInclude = { project: { select: { name: true } } } as const;

/** Dépose une analyse SEO : Search Console enrichit le dossier si elle est configurée, sans être obligatoire. */
export async function createAudit(gsc: GscClient | null, site: SiteInfo, range: SearchRange, fetchImpl: FetchLike = fetch, now = Date.now()): Promise<RunDto> {
  const pending = await prisma.claudeRun.findFirst({ where: { kind: "SEO_AUDIT", siteId: site.id, status: { in: ["QUEUED", "RUNNING"] } }, select: { id: true } });
  if (pending) throw new HttpError(409, "Une analyse de ce site est déjà en cours : attendez qu'elle se termine (ou arrêtez-la).");

  if (!site.domain.trim()) throw new HttpError(400, "Ce site n'a pas de domaine : impossible de lire ses pages.");
  const found = gsc ? await seoSearchData(gsc, site.domain, range, now) : null;
  // Configuration absente, site trop récent ou propriété absente : l'analyse se fait sur les pages, le sitemap et Google.
  let noSearchConsole: string | undefined;
  if (!gsc) noSearchConsole = "Aucun accès Search Console configuré (GSC_CREDENTIALS absent)";
  else if (found && !("property" in found)) noSearchConsole = `Search Console ne connaît pas « ${site.domain} » pour ce compte`;
  else if (found && found.queries.length === 0) noSearchConsole = "aucun mot-clé dans Search Console sur la période (site ou propriété trop récents, ou trop peu d'affichages)";
  const data = found && "property" in found ? found : emptySearchData(range, now);

  // Mots-clés suivis du site et leurs dernières 1res pages Google (relevé hebdomadaire de la collecte : aucune recherche à la demande).
  const targets = await prepareTargets(site.id, site.domain, now);
  const dossier = await buildDossier(site, data, fetchImpl, new Date(now), targets, noSearchConsole);
  const run = await prisma.claudeRun.create({
    data: {
      kind: "SEO_AUDIT",
      siteId: site.id,
      siteDomain: site.domain,
      title: `Analyse SEO · ${site.domain}`,
      body: `${noSearchConsole ? `Sans Search Console (${noSearchConsole}) : accueil et pages principales du sitemap` : `Search Console du ${data.period.start} au ${data.period.end} comparé au ${data.previousPeriod.start} → ${data.previousPeriod.end} · ${dossier.keywords.length} mots-clés`} · ${dossier.pages.length} pages lues · mots-clés suivis : ${targets.trackedTotal ?? targets.tracked.length}/${targets.maxTracked} · 1res pages Google (dernier relevé) : ${targets.serp.length}${targets.serpError ? " (relevé Google indisponible)" : ""}.`,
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

/**
 * Le pont site ↔ dépôt est `ProjectRepo.siteId = keywordSiteKey(site)` (UUID Umami s'il existe, sinon l'identifiant du Site). L'identifiant reçu
 * (`/api/analytics/[id]/repo`, `ClaudeRun.siteId`) est soit l'UUID Umami, soit l'identifiant du Site : on le résout en Site (par UUID Umami puis par
 * identifiant). `keys` regroupe toutes les clés possibles du site (les liaisons faites avant l'ajout d'un UUID Umami restent reconnues) ;
 * `key` est celle qu'on écrit. Identifiant inconnu : traité comme une clé brute, sans contrôle d'archivage.
 */
async function resolveRepoSite(id: string): Promise<{ key: string; keys: string[]; archivedAt: Date | null }> {
  const select = { id: true, umamiWebsiteId: true, archivedAt: true } as const;
  const site = (await prisma.site.findUnique({ where: { umamiWebsiteId: id }, select })) ?? (await prisma.site.findUnique({ where: { id }, select }));
  if (!site) return { key: id, keys: [id], archivedAt: null };
  const key = keywordSiteKey(site);
  return { key, keys: [...new Set([key, site.id, ...(site.umamiWebsiteId ? [site.umamiWebsiteId] : [])])], archivedAt: site.archivedAt };
}

export async function getSiteRepo(siteId: string): Promise<SiteRepoDto> {
  const { keys } = await resolveRepoSite(siteId);
  const repos = await prisma.projectRepo.findMany({ include: { project: { select: { id: true, name: true } } }, orderBy: { fullName: "asc" } });
  const linked = repos.find((r) => r.siteId !== null && keys.includes(r.siteId));
  return {
    linked: linked ? { id: linked.id, fullName: linked.fullName, projectId: linked.project.id, projectName: linked.project.name } : null,
    options: repos.map((r) => ({ id: r.id, fullName: r.fullName, projectName: r.project.name, siteId: r.siteId })),
  };
}

/** Relie (ou délie, repoId null) un site à un dépôt. Un dépôt ne contient le code que d'un seul site, et inversement. */
export async function setSiteRepo(siteId: string, repoId: string | null): Promise<SiteRepoDto> {
  const { key, keys, archivedAt } = await resolveRepoSite(siteId);
  if (archivedAt) throw new HttpError(400, "Ce site est archivé : réactivez-le pour modifier son dépôt.");
  await prisma.$transaction(async (tx) => {
    await tx.projectRepo.updateMany({ where: { siteId: { in: keys } }, data: { siteId: null } });
    if (repoId) {
      const repo = await tx.projectRepo.findUnique({ where: { id: repoId } });
      if (!repo) throw new HttpError(404, "Dépôt introuvable.");
      if (repo.siteId && !keys.includes(repo.siteId)) throw new HttpError(409, `Le dépôt ${repo.fullName} est déjà relié à un autre site.`);
      await tx.projectRepo.update({ where: { id: repoId }, data: { siteId: key } });
    }
  });
  return getSiteRepo(siteId);
}

// ─────────────────────────────────────────────────────────────
// Rapport en Markdown (téléchargement, et dépôt du site)
// ─────────────────────────────────────────────────────────────

const runLink = (id: string) => `${getEnv().APP_URL.replace(/\/+$/, "")}/runs/${id}`;

export interface ReportMarkdown {
  fileName: string;
  day: string;
  markdown: string;
  siteId: string | null;
  siteDomain: string | null;
  summary: string;
}

/** Le rapport d'une analyse en Markdown (404 si ce n'est pas une analyse SEO, 409 tant qu'il n'y a pas de rapport). */
export async function reportMarkdown(runId: string): Promise<ReportMarkdown> {
  const run = await prisma.claudeRun.findUnique({ where: { id: runId } });
  if (!run || run.kind !== "SEO_AUDIT") throw new HttpError(404, "Analyse SEO introuvable.");
  const report = readReport(run.report);
  if (!report) throw new HttpError(409, "Cette analyse n'a pas (encore) de rapport.");
  let dossier: SeoDossier | null = null;
  try {
    dossier = run.dossier ? (JSON.parse(run.dossier) as SeoDossier) : null;
  } catch {
    dossier = null;
  }
  const day = reportDay(run);
  return { fileName: seoReportFileName(day), day, markdown: seoReportMarkdown({ report, dossier, run, runUrl: runLink(run.id) }), siteId: run.siteId, siteDomain: run.siteDomain, summary: report.summary };
}

/** Ce que le relais verse dans le dépôt du site après une analyse réussie (par pull request). */
export interface ReportPublication {
  repo: string;
  defaultBranch: string | null;
  dir: string;
  fileName: string;
  markdown: string;
  /** Écrit seulement si le dossier n'a pas encore de README. */
  readme: string;
  title: string;
  body: string;
}

/** `null` : le site n'est relié à aucun dépôt (le rapport reste téléchargeable depuis le dashboard). */
export async function reportPublication(runId: string): Promise<ReportPublication | null> {
  const md = await reportMarkdown(runId);
  if (!md.siteId) return null;
  const { keys } = await resolveRepoSite(md.siteId);
  const repo = await prisma.projectRepo.findFirst({ where: { siteId: { in: keys } }, select: { fullName: true, defaultBranch: true } });
  if (!repo) return null;
  return {
    repo: repo.fullName,
    defaultBranch: repo.defaultBranch,
    dir: SEO_REPORTS_DIR,
    fileName: md.fileName,
    markdown: md.markdown,
    readme: SEO_REPORTS_README,
    title: `Rapport SEO du ${md.day}${md.siteDomain ? ` · ${md.siteDomain}` : ""}`,
    body: [
      `Rapport de l'analyse SEO du ${md.day}, versé dans \`${SEO_REPORTS_DIR}/\` pour l'équipe et les agents qui travaillent sur ce dépôt.`,
      "",
      "## Synthèse",
      md.summary.trim().slice(0, 3000) || "(pas de synthèse)",
      "",
      "Documentation seulement : aucun changement du site. Une fois fusionné, les agents le trouvent sur la branche principale.",
      "",
      "---",
      `🤖 Généré par Claude Code via Mission Control · [analyse dans le dashboard](${runLink(runId)}).`,
    ].join("\n"),
  };
}
