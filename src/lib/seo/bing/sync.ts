/**
 * Bing Webmaster Tools — collecte d'un site (bouton « Mettre à jour ») et collecte quotidienne de tous les sites (worker).
 * Sept lectures par site : trafic par jour, requêtes, pages, exploration, adresses en erreur, sitemaps, quota d'envoi d'URL.
 * Bing renvoie tout son historique disponible à chaque appel : les lignes reçues remplacent celles des mêmes dates.
 */
import { sharedBingClient, type BingClient } from "@/lib/bing/client";
import { prisma } from "@/lib/db";
import { HttpError, notFound } from "@/lib/http";
import { matchBingSite, parseCrawl, parseFeeds, parseIssues, parseQuota, parseStats, parseTraffic, parseUserSites } from "./logic";

/** Une collecte « en cours » sans nouvelle depuis ce délai est considérée comme interrompue. */
const RUNNING_STALE_MS = 15 * 60_000;
/** Intervalle entre deux collectes automatiques d'un même site. */
export const BING_AUTO_INTERVAL_MS = 20 * 3_600_000;
/** Pas plus de lignes de requêtes / pages par collecte (garde-fou de taille de base). */
const MAX_STAT_ROWS = 20_000;
const MAX_ISSUES = 2_000;

export interface BingSyncResult {
  status: "ok" | "no-site";
  rows: number;
  siteUrl: string | null;
}

function errorText(err: unknown): string {
  if (err instanceof HttpError) return err.message.slice(0, 400);
  return "La collecte Bing a échoué (erreur inattendue, détail dans les journaux du serveur).";
}

/** Collecte un site maintenant. Lève une HttpError (message en français) si la collecte est impossible ; l'état du site est toujours mis à jour. */
export async function syncBingSite(siteId: string, client: BingClient | null = sharedBingClient(), now: Date = new Date()): Promise<BingSyncResult> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, domain: true, archivedAt: true, bingState: { select: { status: true, startedAt: true } } } });
  if (!site) throw notFound("Site");
  if (site.archivedAt) throw new HttpError(409, "Ce site est archivé : plus aucune collecte Bing.");
  if (!client) throw new HttpError(503, "La clé d'API Bing Webmaster Tools n'est pas configurée sur le serveur (BING_WEBMASTER_API_KEY).");
  const st = site.bingState;
  if (st?.status === "running" && st.startedAt && now.getTime() - st.startedAt.getTime() < RUNNING_STALE_MS) {
    throw new HttpError(409, "Une collecte Bing est déjà en cours pour ce site.");
  }

  await prisma.bingSiteState.upsert({ where: { siteId }, create: { siteId, status: "running", startedAt: now }, update: { status: "running", startedAt: now, error: null } });

  try {
    const sites = parseUserSites(await client.get("GetUserSites"));
    const siteUrl = matchBingSite(sites, site.domain);
    if (!siteUrl) {
      await prisma.bingSiteState.update({
        where: { siteId },
        data: { status: "no-site", siteUrl: null, error: null, visibleSites: JSON.stringify(sites.map((s) => s.url).slice(0, 50)) },
      });
      return { status: "no-site", rows: 0, siteUrl: null };
    }

    const p = { siteUrl };
    const [traffic, queries, pages, crawl, issues, feeds, quota] = await Promise.all([
      client.get("GetRankAndTrafficStats", p).then(parseTraffic),
      client.get("GetQueryStats", p).then(parseStats),
      client.get("GetPageStats", p).then(parseStats),
      client.get("GetCrawlStats", p).then(parseCrawl),
      client.get("GetCrawlIssues", p).then(parseIssues),
      // Sitemaps et quota : utiles mais secondaires ; leur échec n'empêche pas la collecte.
      client.get("GetFeeds", p).then(parseFeeds, () => null),
      client.get("GetUrlSubmissionQuota", p).then(parseQuota, () => null),
    ]);
    const q = queries.slice(0, MAX_STAT_ROWS);
    const pg = pages.slice(0, MAX_STAT_ROWS);
    const datesOf = (rows: { date: string }[]) => [...new Set(rows.map((r) => r.date))];

    await prisma.$transaction([
      prisma.bingTrafficDay.deleteMany({ where: { siteId, date: { in: datesOf(traffic) } } }),
      prisma.bingTrafficDay.createMany({ data: traffic.map((r) => ({ siteId, ...r })) }),
      prisma.bingQueryStat.deleteMany({ where: { siteId, date: { in: datesOf(q) } } }),
      prisma.bingQueryStat.createMany({ data: q.map(({ key, ...r }) => ({ siteId, query: key, ...r })) }),
      prisma.bingPageStat.deleteMany({ where: { siteId, date: { in: datesOf(pg) } } }),
      prisma.bingPageStat.createMany({ data: pg.map(({ key, ...r }) => ({ siteId, page: key, ...r })) }),
      prisma.bingCrawlDay.deleteMany({ where: { siteId, date: { in: datesOf(crawl) } } }),
      prisma.bingCrawlDay.createMany({ data: crawl.map((r) => ({ siteId, ...r })) }),
      prisma.bingCrawlIssue.deleteMany({ where: { siteId } }),
      prisma.bingCrawlIssue.createMany({ data: issues.slice(0, MAX_ISSUES).map((r) => ({ siteId, ...r, seenAt: now })) }),
      prisma.bingSiteState.update({
        where: { siteId },
        data: {
          status: "ok",
          siteUrl,
          error: null,
          visibleSites: "[]",
          lastSuccessAt: now,
          ...(feeds ? { feeds: JSON.stringify(feeds.slice(0, 100)) } : {}),
          ...(quota ? { quotaDaily: quota.daily, quotaMonthly: quota.monthly } : {}),
        },
      }),
    ]);
    return { status: "ok", rows: traffic.length + q.length + pg.length + crawl.length, siteUrl };
  } catch (err) {
    if (!(err instanceof HttpError)) console.error("[bing] collecte", siteId, (err as Error)?.name ?? "erreur");
    await prisma.bingSiteState.update({ where: { siteId }, data: { status: "error", error: errorText(err) } }).catch(() => undefined);
    throw err instanceof HttpError ? err : new HttpError(502, errorText(err));
  }
}

/**
 * Passage du worker : collecte chaque site non archivé dont la dernière collecte réussie date de plus de 20 h (ou jamais).
 * Un site en échec est retenté au passage suivant (toutes les heures). Sans clé : rien à faire.
 */
export async function runBingImports(client: BingClient | null = sharedBingClient(), now: Date = new Date()): Promise<{ sites: number; rows: number; failures: number }> {
  if (!client) return { sites: 0, rows: 0, failures: 0 };
  const sites = await prisma.site.findMany({
    where: { archivedAt: null },
    select: { id: true, bingState: { select: { status: true, lastSuccessAt: true, startedAt: true } } },
    orderBy: { createdAt: "asc" },
  });
  let done = 0;
  let rows = 0;
  let failures = 0;
  for (const s of sites) {
    const st = s.bingState;
    const fresh = st?.lastSuccessAt && now.getTime() - st.lastSuccessAt.getTime() < BING_AUTO_INTERVAL_MS;
    // « Aucun site Bing » : on revérifie une fois par jour (le site a pu être ajouté entre-temps).
    const noSiteRecently = st?.status === "no-site" && st.startedAt && now.getTime() - st.startedAt.getTime() < BING_AUTO_INTERVAL_MS;
    if (fresh || noSiteRecently) continue;
    try {
      const r = await syncBingSite(s.id, client, now);
      done++;
      rows += r.rows;
    } catch {
      failures++;
    }
  }
  return { sites: done, rows, failures };
}
