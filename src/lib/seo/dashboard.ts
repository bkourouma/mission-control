/**
 * Page « Projets » (`/seo`) et résumé de visibilité d'un site : lectures GROUPÉES pour tous les sites en un nombre
 * FIXE de requêtes (aucun N+1). Les calculs sont dans `dashboard-logic.ts` (purs, testés sans base).
 * Chaque bloc a ses états (aucune propriété, aucune donnée, aucun mot-clé…) : une source absente ne casse jamais l'écran.
 */
import { prisma } from "@/lib/db";
import { buildTrafficBlock, groupByFolder, speedBlockFromCompact, toOpenAlertItem, trafficRanges, visibilityBlockFromRank, type ClickDay } from "@/lib/seo/dashboard-logic";
import { countOpenAlerts, listAlerts } from "@/lib/seo/alerts/queries";
import type { TaskMarker } from "@/lib/seo/actions/types";
import { loadTaskMarkers, MAX_MARKER_RANGE_DAYS } from "@/lib/seo/actions/markers";
import { loadHealthBlocks } from "@/lib/seo/dashboard-health";
import { homeExclusionCardText } from "@/lib/seo/indexation/labels";
import { getHomeIndexationBatch } from "@/lib/seo/indexation/read";
import type { HealthBlock, OpenAlertsBlock, ProjectCard, ProjectCardIndexation, ProjectsDashboard, VisibilityBlock } from "@/lib/seo/dashboard-types";
import { loadSiteRankBlocks } from "@/lib/seo/rank-queries";
import { getPagespeedKeyState } from "@/lib/seo/speed/pagespeed-client";
import { getHomeSpeedCompactBatch } from "@/lib/seo/speed/read";
import type { HomeSpeedCompact } from "@/lib/seo/speed/read-types";
import { DATA_END_STALE_DAYS, shiftWindowsToDataEnd } from "@/lib/seo/data-end";
import { GSC_LAG_DAYS, shiftDays, todayIso } from "@/lib/seo/period";

export * from "@/lib/seo/dashboard-logic";
export { cardMatches, countCards, filterCards, hideArchived, normalizeSearch } from "@/lib/seo/dashboard-filter";

/** Nombre d'alertes listées dans le bloc « Alertes ouvertes » de la vue d'ensemble. */
export const OPEN_ALERTS_LIMIT = 5;

/**
 * Bloc « Alertes ouvertes » d'un site : nombre d'alertes OPEN et les plus importantes (tri du serveur : gravité puis dernier
 * constat, les critiques d'abord). Peut lever (site absent, base illisible) : l'appelant l'attrape et masque le bloc.
 */
export async function loadOpenAlertsBlock(siteId: string): Promise<OpenAlertsBlock> {
  if (!siteId) return { count: 0, items: [] };
  const [counts, list] = await Promise.all([countOpenAlerts([siteId]), listAlerts(siteId, { status: "OPEN", page: 1, limit: OPEN_ALERTS_LIMIT })]);
  return { count: counts[siteId] ?? 0, items: list.alerts.map(toOpenAlertItem) };
}

/**
 * Repères de réalisation d'une courbe, jamais bloquants : un échec de lecture (intervalle trop long, base illisible) est
 * journalisé et donne une liste vide, la courbe s'affiche alors sans repères.
 */
export async function safeTaskMarkers(siteId: string, range: { from: string; to: string }): Promise<TaskMarker[]> {
  try {
    // Intervalle plafonné : au-delà de 800 jours on ne garde que les plus récents plutôt que d'échouer.
    const floor = shiftDays(range.to, -(MAX_MARKER_RANGE_DAYS - 1));
    const from = range.from < floor ? floor : range.from;
    return await loadTaskMarkers(siteId, from, range.to);
  } catch (error) {
    console.error("[seo] repères de réalisation illisibles", error);
    return [];
  }
}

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

export interface ProjectsDashboardOptions {
  includeArchived?: boolean;
  now?: Date;
  /**
   * FACULTATIF, faux par défaut (comportement historique inchangé). Vrai : la période « Trafic » de chaque carte finit au dernier
   * jour livré par Google pour ce site (`max(GscDay.date)`, device ALL) quand le retard est normal (1 à `DATA_END_STALE_DAYS`
   * jours) : 28 jours complets comparés aux 28 d'avant, au lieu d'une période « partielle » sans variation. Collecte arrêtée
   * depuis plus longtemps, données à jour ou aucune donnée : carte identique au comportement par défaut. Une lecture groupée
   * de plus (`groupBy` par site), quel que soit le nombre de sites. `trafficRange` reste la période théorique ; la période
   * réelle de chaque carte est dans `traffic.startDate` / `traffic.endDate`.
   */
  alignTrafficToDataEnd?: boolean;
}

/**
 * Toutes les cartes de la page « Projets », rangées par dossier. Requêtes : sites, dossiers, GscDay, la lecture groupée des positions
 * (8 au plus) celle de la vitesse (3 au plus), celle de la santé (3), celle des alertes ouvertes (1) puis celle des inspections d'indexation (1), quel que soit le nombre de sites. Sites archivés exclus sauf `includeArchived`.
 */
export async function loadProjectsDashboard(opts: ProjectsDashboardOptions = {}): Promise<ProjectsDashboard> {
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
  const align = opts.alignTrafficToDataEnd === true;
  // Dernier jour livré par site (option `alignTrafficToDataEnd` seulement) : une lecture groupée, nombre fixe de requêtes.
  const latestOf = new Map<string, string>();
  if (align && gscSiteIds.length) {
    const maxRows = await prisma.gscDay.groupBy({ by: ["siteId"], where: { siteId: { in: gscSiteIds }, device: "ALL" }, _max: { date: true } });
    for (const r of maxRows) if (r._max.date) latestOf.set(r.siteId, r._max.date);
  }
  // Fin de période de chaque carte : théorique par défaut ; reculée au dernier jour livré (retard normal) avec l'option.
  const trafficEndOf = (siteId: string) => (align ? shiftWindowsToDataEnd(current, previous, latestOf.get(siteId)).current.to : to);
  // Avec l'option, la période précédente peut reculer de `DATA_END_STALE_DAYS` jours au plus : la lecture commence d'autant plus tôt.
  const readFrom = align ? shiftDays(previous.from, -DATA_END_STALE_DAYS) : previous.from;
  const gscRows = gscSiteIds.length
    ? await prisma.gscDay.findMany({
        where: { siteId: { in: gscSiteIds }, device: "ALL", date: { gte: readFrom, lte: current.to } },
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

  // Vitesse : UNE lecture groupée pour tous les sites (accueil sur mobile) ; l'état de la clé est lu une seule fois.
  let keyConfigured = getPagespeedKeyState().configured;
  let speedOf: Record<string, HomeSpeedCompact | null> = {};
  try {
    speedOf = await getHomeSpeedCompactBatch(sites.map((s) => s.id));
  } catch (err) {
    // Des mesures illisibles ne doivent pas casser la page : les blocs retombent sur « Pas encore mesuré ».
    console.error("[seo/dashboard] vitesse", err);
    speedOf = {};
    keyConfigured = true; // lecture en échec : on ne prétend pas que la clé manque
  }

  // Santé : UNE lecture groupée (audits réussis, en cours, échoués) pour tous les sites.
  let healthOf = new Map<string, HealthBlock>();
  try {
    healthOf = await loadHealthBlocks(sites.map((s) => s.id));
  } catch (err) {
    // Des audits illisibles ne doivent pas casser la page : les blocs retombent sur « Aucun audit ».
    console.error("[seo/dashboard] santé", err);
  }

  // Alertes ouvertes : UNE requête groupée (groupBy siteId) pour tous les sites.
  let alertsOf: Record<string, number> = {};
  try {
    alertsOf = await countOpenAlerts(sites.map((s) => s.id));
  } catch (err) {
    // Des alertes illisibles ne doivent pas casser la page : 0 partout, aucune pastille.
    console.error("[seo/dashboard] alertes", err);
  }

  // Indexation de l'accueil (sites actifs) : UNE lecture groupée des inspections déjà enregistrées, aucune inspection lancée.
  const indexationOf = new Map<string, ProjectCardIndexation>();
  try {
    const statuses = await getHomeIndexationBatch(sites.filter((s) => !s.archivedAt), { now });
    for (const [siteId, status] of statuses) {
      const text = homeExclusionCardText(status);
      if (text) indexationOf.set(siteId, text);
    }
  } catch (err) {
    // Des inspections illisibles ne doivent pas casser la page : aucune carte ne porte de bandeau d'indexation.
    console.error("[seo/dashboard] indexation", err);
  }

  const cards: ProjectCard[] = sites.map((s) => ({
    id: s.id,
    name: s.name,
    domain: s.domain,
    folderId: s.folderId,
    archived: s.archivedAt !== null,
    hasGsc: !!s.gscProperty,
    hasUmami: !!s.umamiWebsiteId,
    health: healthOf.get(s.id) ?? { state: "NO_AUDIT" },
    traffic: buildTrafficBlock(!!s.gscProperty, daysOf.get(s.id) ?? [], trafficEndOf(s.id)),
    visibility: visibilityOf.get(s.id) ?? { state: "NO_KEYWORDS" },
    speed: speedBlockFromCompact(speedOf[s.id] ?? null, keyConfigured),
    openAlerts: alertsOf[s.id] ?? 0,
    indexation: indexationOf.get(s.id) ?? null,
  }));

  return { trafficRange: { from: current.from, to }, groups: groupByFolder(cards, folders), activeCount, archivedCount };
}
