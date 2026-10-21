/**
 * Page « Projets » (`/seo`) et résumé de visibilité d'un site : lectures GROUPÉES pour tous les sites en un nombre
 * FIXE de requêtes (aucun N+1). Les calculs sont dans `dashboard-logic.ts` (purs, testés sans base).
 * Chaque bloc a ses états (aucune propriété, aucune donnée, aucun mot-clé…) : une source absente ne casse jamais l'écran.
 */
import { prisma } from "@/lib/db";
import { buildTrafficBlock, groupByFolder, trafficRanges, visibilityBlockFromRank, type ClickDay } from "@/lib/seo/dashboard-logic";
import type { ProjectCard, ProjectsDashboard, VisibilityBlock } from "@/lib/seo/dashboard-types";
import { loadSiteRankBlocks } from "@/lib/seo/rank-queries";
import { GSC_LAG_DAYS, shiftDays, todayIso } from "@/lib/seo/period";

export * from "@/lib/seo/dashboard-logic";
export { cardMatches, countCards, filterCards, hideArchived, normalizeSearch } from "@/lib/seo/dashboard-filter";

/**
 * Bloc de visibilité de chaque `Site.id` demandé (clé = Site.id), en une lecture groupée (`loadSiteRankBlocks`,
 * nombre fixe de requêtes quel que soit le nombre de sites). Un site sans mot-clé suivi donne `NO_KEYWORDS`.
 */
export async function loadVisibilityBlocks(siteIds: string[], now: Date = new Date()): Promise<Map<string, VisibilityBlock>> {
  const ids = [...new Set(siteIds.filter(Boolean))];
  const out = new Map<string, VisibilityBlock>(ids.map((id) => [id, { state: "NO_KEYWORDS" }]));
  if (ids.length === 0) return out;
  const blocks = await loadSiteRankBlocks(ids, now);
  for (const id of ids) out.set(id, visibilityBlockFromRank(blocks.get(id)));
  return out;
}

/**
 * Toutes les cartes de la page « Projets », rangées par dossier. Requêtes : sites, dossiers, GscDay, puis la lecture groupée des positions
 * (8 au plus, quel que soit le nombre de sites). Sites archivés exclus sauf `includeArchived`.
 */
export async function loadProjectsDashboard(opts: { includeArchived?: boolean; now?: Date } = {}): Promise<ProjectsDashboard> {
  const now = opts.now ?? new Date();
  const [allSites, folders] = await Promise.all([
    prisma.site.findMany({
      select: { id: true, name: true, domain: true, folderId: true, gscProperty: true, umamiWebsiteId: true, archivedAt: true },
    }),
    prisma.siteFolder.findMany({ select: { id: true, name: true, position: true }, orderBy: [{ position: "asc" }, { createdAt: "asc" }] }),
  ]);
  const activeCount = allSites.filter((s) => !s.archivedAt).length;
  const archivedCount = allSites.length - activeCount;
  const sites = opts.includeArchived ? allSites : allSites.filter((s) => !s.archivedAt);

  // Search Console : jour Pacifique, dernière journée complète = avant-hier ; 56 jours en une seule requête.
  const to = shiftDays(todayIso(now, "America/Los_Angeles"), -GSC_LAG_DAYS);
  const { current, previous } = trafficRanges(to);
  const gscSiteIds = sites.filter((s) => s.gscProperty).map((s) => s.id);
  const gscRows = gscSiteIds.length
    ? await prisma.gscDay.findMany({
        where: { siteId: { in: gscSiteIds }, device: "ALL", date: { gte: previous.from, lte: current.to } },
        select: { siteId: true, date: true, clicks: true },
      })
    : [];
  const daysOf = new Map<string, ClickDay[]>();
  for (const r of gscRows) {
    const list = daysOf.get(r.siteId) ?? [];
    list.push({ date: r.date, clicks: r.clicks });
    daysOf.set(r.siteId, list);
  }

  let visibilityOf = new Map<string, VisibilityBlock>();
  try {
    visibilityOf = await loadVisibilityBlocks(sites.map((s) => s.id), now);
  } catch (err) {
    // Des relevés illisibles ne doivent pas casser la page : les blocs retombent sur « Aucun mot-clé suivi ».
    console.error("[seo/dashboard] visibilité", err);
  }

  const cards: ProjectCard[] = sites.map((s) => ({
    id: s.id,
    name: s.name,
    domain: s.domain,
    folderId: s.folderId,
    archived: s.archivedAt !== null,
    hasGsc: !!s.gscProperty,
    hasUmami: !!s.umamiWebsiteId,
    health: { state: "SOON" },
    traffic: buildTrafficBlock(!!s.gscProperty, daysOf.get(s.id) ?? [], to),
    visibility: visibilityOf.get(s.id) ?? { state: "NO_KEYWORDS" },
    speed: { state: "SOON" },
  }));

  return { trafficRange: { from: current.from, to }, groups: groupByFolder(cards, folders), activeCount, archivedCount };
}
