import { prisma } from "@/lib/db";
import { getTopRelevantNews } from "./news";
import { resolveBlogProfile } from "./site-profiles";
import type { BlogSiteProfile, NewsItem } from "./types";

export interface SyncNewsDeps {
  fetchNews?: (queries: string[]) => Promise<NewsItem | null>;
  now?: Date;
}

/**
 * Synchronise en tâche de fond les actualités fraîches d'un site et les enregistre dans `SeoIdea`.
 * Cette fonction est appelée par le worker périodique (hors du passage synchrone du superviseur),
 * ce qui respecte la règle d'or : le passage superviseur ne fait aucun appel réseau direct.
 */
export async function syncSiteNews(
  site: { id: string; name: string; domain: string },
  deps: SyncNewsDeps = {}
): Promise<NewsItem | null> {
  const profile: BlogSiteProfile = resolveBlogProfile(site.domain, site.name);
  const fetchNewsFn = deps.fetchNews ?? ((q) => getTopRelevantNews(q));

  const news = await fetchNewsFn(profile.newsQueries);
  if (!news || !news.title) return null;

  const dedupKey = `news:${site.id}:${news.link.replace(/[^a-zA-Z0-9]/g, "-").slice(0, 80)}`;
  const now = deps.now ?? new Date();

  // Enregistre l'idée si elle n'existe pas déjà
  await prisma.seoIdea.upsert({
    where: { dedupKey },
    create: {
      siteId: site.id,
      type: "content",
      source: "serp",
      dedupKey,
      title: news.title,
      keyword: profile.defaultKeywords[0] ?? profile.theme,
      rationale: JSON.stringify({
        newsUrl: news.link,
        snippet: news.snippet,
        date: news.date,
        source: news.source ?? "Presse",
      }),
      priority: "medium",
      status: "NEW",
      createdAt: now,
      updatedAt: now,
      lastSeenAt: now,
    },
    update: {
      lastSeenAt: now,
    },
  });

  return news;
}

/**
 * Parcourt tous les sites actifs pour rafraîchir leur veille d'actualité.
 */
export async function syncAllSitesNews(deps: SyncNewsDeps = {}): Promise<{ checked: number; created: number }> {
  const sites = await prisma.site.findMany({
    where: { archivedAt: null },
    select: { id: true, name: true, domain: true },
  });

  let created = 0;
  for (const s of sites) {
    const item = await syncSiteNews(s, deps);
    if (item) created += 1;
  }

  return { checked: sites.length, created };
}
