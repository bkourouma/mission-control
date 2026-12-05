import { prisma } from "@/lib/db";
import { notFound } from "@/lib/http";
import { overviewLinks } from "@/lib/seo/dashboard-overview";
import { buildInsights } from "./assemble";
import { loadAudit, loadBrand, loadKeywordExits, loadPageExits, loadSiteTotals, loadTopNoClick } from "./loader";
import { insightWindows } from "./windows";
import type { IsoDate } from "@/lib/seo/types";
import type { Insight, InsightsInput } from "./types";

/**
 * Points d'attention d'un site, calculés depuis la base seulement (aucun appel payant ni Internet).
 * Une lecture qui échoue désactive sa règle ; si TOUTES les lectures échouent, l'erreur est relancée (l'appelant affiche
 * son état d'erreur). Site inconnu : erreur 404.
 */
export async function computeInsights(siteId: string, now: Date = new Date(), options: { latest?: IsoDate | null } = {}): Promise<Insight[]> {
  const site = await prisma.site.findUnique({
    where: { id: siteId },
    select: { name: true, brandTerms: true, gscProperty: true, ga4PropertyId: true, umamiWebsiteId: true },
  });
  if (!site) throw notFound("Site");
  const w = insightWindows(now, options.latest);
  const l = overviewLinks(siteId);
  const settled = await Promise.allSettled([
    loadBrand(siteId, site.brandTerms, site.name, w),
    loadTopNoClick(siteId, w),
    loadSiteTotals(siteId, w),
    loadPageExits(siteId, w),
    loadKeywordExits(siteId),
    loadAudit(siteId),
  ]);
  if (settled.every((s) => s.status === "rejected")) throw (settled[0] as PromiseRejectedResult).reason;
  const ok = <T,>(r: PromiseSettledResult<T>): T | null => {
    if (r.status === "fulfilled") return r.value;
    console.error("[seo] points d'attention : une lecture a échoué", r.reason);
    return null;
  };
  const input: InsightsInput = {
    brand: ok(settled[0]),
    topNoClick: ok(settled[1]),
    siteTotals: ok(settled[2]),
    pageExits: ok(settled[3]),
    keywordExits: ok(settled[4]),
    audit: ok(settled[5]),
    sources: { gsc: Boolean(site.gscProperty?.trim()), ga4: Boolean(site.ga4PropertyId?.trim()), umami: Boolean(site.umamiWebsiteId?.trim()) },
    links: { queries: l.queries, pages: l.pages, searchConsole: l.searchConsole, positions: l.positions, audit: l.audit, settings: l.settings },
  };
  return buildInsights(input);
}
