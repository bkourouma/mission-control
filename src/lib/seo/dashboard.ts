/**
 * Page « Projets » (`/seo`) et résumé de visibilité d'un site : lectures GROUPÉES pour tous les sites en un nombre
 * FIXE de requêtes (aucun N+1). Les calculs sont dans `dashboard-logic.ts` (purs, testés sans base).
 * Chaque bloc a ses états (aucune propriété, aucune donnée, pas d'Umami…) : une source absente ne casse jamais l'écran.
 */
import { prisma } from "@/lib/db";
import { buildTrafficBlock, buildVisibilityBlock, groupByFolder, trafficRanges, type ClickDay, type TrackedKeyword } from "@/lib/seo/dashboard-logic";
import type { ProjectCard, ProjectsDashboard, VisibilityBlock } from "@/lib/seo/dashboard-types";
import { GSC_LAG_DAYS, shiftDays, todayIso } from "@/lib/seo/period";

export * from "@/lib/seo/dashboard-logic";
export { cardMatches, countCards, filterCards, hideArchived, normalizeSearch } from "@/lib/seo/dashboard-filter";

/**
 * Bloc de visibilité de chaque UUID Umami demandé (clé = UUID), en 2 requêtes quel que soit le nombre de sites :
 * les mots-clés TRACKED puis leurs relevés (position, date, mot-clé : jamais la colonne JSON `results`).
 * Un UUID sans mot-clé suivi donne `NO_KEYWORDS`. Les relevés postérieurs à `now` sont ignorés.
 */
export async function loadVisibilityBlocks(umamiWebsiteIds: string[], now: Date = new Date()): Promise<Map<string, VisibilityBlock>> {
  const ids = [...new Set(umamiWebsiteIds.filter(Boolean))];
  const out = new Map<string, VisibilityBlock>(ids.map((id) => [id, { state: "NO_KEYWORDS" }]));
  if (ids.length === 0) return out;

  const keywords = await prisma.seoKeyword.findMany({ where: { siteId: { in: ids }, status: "TRACKED" }, select: { id: true, siteId: true } });
  if (keywords.length === 0) return out;
  const checks = await prisma.serpCheck.findMany({
    where: { keywordId: { in: keywords.map((k) => k.id) }, checkedAt: { lte: now } },
    select: { keywordId: true, ownPosition: true, checkedAt: true },
    orderBy: { checkedAt: "asc" },
  });

  const checksOf = new Map<string, TrackedKeyword["checks"]>();
  for (const c of checks) {
    const list = checksOf.get(c.keywordId) ?? [];
    list.push({ checkedAt: c.checkedAt.toISOString(), ownPosition: c.ownPosition });
    checksOf.set(c.keywordId, list);
  }
  const bySite = new Map<string, TrackedKeyword[]>();
  for (const k of keywords) {
    const list = bySite.get(k.siteId) ?? [];
    list.push({ checks: checksOf.get(k.id) ?? [] });
    bySite.set(k.siteId, list);
  }
  for (const [siteId, list] of bySite) out.set(siteId, buildVisibilityBlock(list));
  return out;
}

/**
 * Toutes les cartes de la page « Projets », rangées par dossier. Requêtes : sites, dossiers, GscDay, mots-clés, relevés
 * (5 au plus, quel que soit le nombre de sites). Sites archivés exclus sauf `includeArchived`.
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
    visibilityOf = await loadVisibilityBlocks(sites.flatMap((s) => (s.umamiWebsiteId ? [s.umamiWebsiteId] : [])), now);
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
    visibility: s.umamiWebsiteId ? (visibilityOf.get(s.umamiWebsiteId) ?? { state: "NO_KEYWORDS" }) : { state: "NO_UMAMI" },
    speed: { state: "SOON" },
  }));

  return { trafficRange: { from: current.from, to }, groups: groupByFolder(cards, folders), activeCount, archivedCount };
}
