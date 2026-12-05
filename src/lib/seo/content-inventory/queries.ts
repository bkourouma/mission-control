/**
 * Lectures de l'inventaire de contenu (page « Contenus »). SERVEUR uniquement (accès base).
 *
 * Sources, toutes BORNÉES (aucune table lue en entier) :
 *  - audit : dernier audit SUCCESS dont le détail n'est pas purgé (startedAt décroissant, puis id) ; 20 000 pages au plus. Les pages
 *    dont le `contentType` est connu et n'est pas du HTML (images, PDF, flux…) sont ignorées : ce ne sont pas des contenus ;
 *  - Search Console : `getPageWindowStats` (90 j, 90 j précédents, 28 j en une passe), requêtes « à portée de main » et cannibalisées
 *    sur les 28 derniers jours (mêmes lectures que les onglets du même nom) ; déclin par la règle unique (`gsc-decline-rule.ts`) ;
 *  - GA4 : somme par page d'arrivée sur les 90 jours finissant au dernier jour GA4 du site, 20 000 pages au plus, même portée que
 *    Search Console (`landingPathScopeSql`).
 * Les fenêtres suivent les DONNÉES (dernier jour connu), pas l'horloge : une collecte en retard ne vide pas l'écran.
 */
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { clicksTrend, isDecliningClicks } from "@/lib/seo/gsc-decline-rule";
import { declineWindows } from "@/lib/seo/gsc-opportunities";
import { getCannibalization, getPageWindowStats, getStrikingDistance } from "@/lib/seo/gsc-opportunities-queries";
import { shiftDays } from "@/lib/seo/period";
import { landingPathScopeSql, loadPageScopeRule } from "@/lib/seo/scope-filter";
import type { DateRange } from "@/lib/seo/types";
import { mergeInventory } from "./merge";
import type { InventoryAuditFacts, InventoryGa4Facts, InventoryGscFacts, InventoryRow, InventorySources } from "./types";

/** Plafond de lignes lues par source. */
export const INVENTORY_READ_LIMIT = 20_000;
const WINDOW_DAYS = 90;
const RECENT_DAYS = 28;

export interface InventoryData {
  site: { id: string; domain: string; name: string; archived: boolean };
  sources: InventorySources & { gscProperty: boolean; ga4Property: boolean };
  audit: { id: string; finishedAt: string | null } | null;
  windows: { gsc90: DateRange; gscPrevious90: DateRange; gsc28: DateRange; ga4: DateRange | null } | null;
  /** Fenêtre GA4 même sans Search Console (`windows` est alors null). */
  ga4Window: DateRange | null;
  rows: InventoryRow[];
}

const num = (v: unknown): number => (v == null ? 0 : Number(v));

/** Page HTML (ou de type inconnu, donc gardée). */
export function isHtmlContentType(contentType: string | null): boolean {
  if (!contentType) return true;
  return /html/i.test(contentType);
}

async function loadAudit(siteId: string): Promise<{ audit: { id: string; finishedAt: string | null } | null; pages: InventoryAuditFacts[] }> {
  const audit = await prisma.siteAudit.findFirst({
    where: { siteId, status: "SUCCESS", detailsPurgedAt: null },
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    select: { id: true, finishedAt: true },
  });
  if (!audit) return { audit: null, pages: [] };
  const rows = await prisma.auditPage.findMany({
    where: { auditId: audit.id },
    orderBy: { id: "asc" },
    take: INVENTORY_READ_LIMIT,
    select: { url: true, title: true, wordCount: true, depth: true, inlinks: true, statusCode: true, indexable: true, contentType: true },
  });
  const pages = rows
    .filter((r) => isHtmlContentType(r.contentType))
    .map((r) => ({ url: r.url, title: r.title, wordCount: r.wordCount, depth: r.depth, inlinks: r.inlinks, statusCode: r.statusCode, indexable: r.indexable }));
  return { audit: { id: audit.id, finishedAt: audit.finishedAt ? audit.finishedAt.toISOString() : null }, pages };
}

async function loadGa4(siteId: string, rule: Awaited<ReturnType<typeof loadPageScopeRule>>): Promise<{ has: boolean; range: DateRange | null; rows: (InventoryGa4Facts & { landingPage: string })[] }> {
  const latest = await prisma.ga4DailyPage.aggregate({ where: { siteId }, _max: { date: true } });
  const to = latest._max.date;
  if (!to) return { has: false, range: null, rows: [] };
  const range: DateRange = { from: shiftDays(to, -(WINDOW_DAYS - 1)), to };
  const scope = rule ? Prisma.sql` AND ${landingPathScopeSql(Prisma.sql`"landingPage"`, rule)}` : Prisma.empty;
  const raw = await prisma.$queryRaw<{ lp: string; s: unknown; c: unknown }[]>`
    SELECT "landingPage" AS lp, SUM("sessions") AS s, SUM("conversions") AS c
    FROM "Ga4DailyPage"
    WHERE "siteId" = ${siteId} AND "date" >= ${range.from} AND "date" <= ${range.to}${scope}
    GROUP BY "landingPage"
    ORDER BY SUM("sessions") DESC, "landingPage" ASC
    LIMIT ${INVENTORY_READ_LIMIT}`;
  return { has: true, range, rows: raw.map((r) => ({ landingPage: r.lp, sessions90: num(r.s), conversions90: num(r.c) })) };
}

/** Faits Search Console d'une page à partir des chiffres par fenêtre ; position nulle sans impression. */
export function gscFactsFromWindows(p: {
  clicks: number; impressions: number; position: number; previousClicks: number; clicks28: number; impressions28: number; position28: number;
}): InventoryGscFacts {
  return {
    clicks28: p.clicks28,
    impressions28: p.impressions28,
    position28: p.impressions28 > 0 ? p.position28 : null,
    clicks90: p.clicks,
    impressions90: p.impressions,
    position90: p.impressions > 0 ? p.position : null,
    previousClicks90: p.previousClicks,
    trend: clicksTrend(p.clicks, p.previousClicks),
    declining: isDecliningClicks(p.clicks, p.previousClicks),
  };
}

/** Inventaire complet d'un site, ou null si le site est introuvable. */
export async function loadInventory(siteId: string): Promise<InventoryData | null> {
  const site = await prisma.site.findUnique({
    where: { id: siteId },
    select: { id: true, domain: true, name: true, archivedAt: true, gscProperty: true, ga4PropertyId: true },
  });
  if (!site) return null;

  const rule = await loadPageScopeRule(siteId);
  const [{ audit, pages }, ga4, bounds] = await Promise.all([
    loadAudit(siteId),
    loadGa4(siteId, rule),
    prisma.gscDay.aggregate({ where: { siteId, device: "ALL" }, _min: { date: true }, _max: { date: true } }),
  ]);

  const latest = bounds._max.date;
  const hasGsc = latest !== null;
  let windows: InventoryData["windows"] = null;
  let gsc: (InventoryGscFacts & { url: string })[] = [];
  let striking: { query: string; page: string | null }[] = [];
  let cannibal: { query: string; preferredPage: string; pages: { page: string }[] }[] = [];

  if (latest) {
    const dw = declineWindows(latest, bounds._min.date ?? null);
    const range28: DateRange = { from: shiftDays(latest, -(RECENT_DAYS - 1)), to: latest };
    windows = { gsc90: dw.current, gscPrevious90: dw.previous, gsc28: range28, ga4: ga4.range };
    const [stats, strikingRes, cannibalRes] = await Promise.all([
      getPageWindowStats(siteId, dw, { range28, limit: INVENTORY_READ_LIMIT, scopeRule: rule }),
      getStrikingDistance(siteId, range28, { scopeRule: rule }),
      getCannibalization(siteId, range28, { scopeRule: rule }),
    ]);
    gsc = stats.map((p) => ({ url: p.page, ...gscFactsFromWindows(p) }));
    striking = strikingRes.rows.map((r) => ({ query: r.query, page: r.page }));
    cannibal = cannibalRes.map((r) => ({ query: r.query, preferredPage: r.preferredPage, pages: r.pages.map((p) => ({ page: p.page })) }));
  }

  const sources: InventorySources = { hasAudit: audit !== null, hasGsc, hasGa4: ga4.has };
  const rows = mergeInventory({ siteDomain: site.domain, auditPages: pages, gsc, ga4: ga4.rows, striking, cannibal, sources });
  return {
    site: { id: site.id, domain: site.domain, name: site.name, archived: site.archivedAt !== null },
    sources: { ...sources, gscProperty: Boolean(site.gscProperty?.trim()), ga4Property: Boolean(site.ga4PropertyId?.trim()) },
    audit,
    windows,
    ga4Window: ga4.range,
    rows,
  };
}
