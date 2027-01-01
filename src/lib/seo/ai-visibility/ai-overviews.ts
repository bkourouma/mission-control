import { READABLE_CHECK } from "@/lib/seo/rank-measure";
import { prisma } from "@/lib/db";
import { parseFeatureHolders, parseSerpFeatures } from "@/lib/seo/rank-types";
import { buildAiOverviews, windowStart, type AiOverviewsData, type OverviewCheck } from "./ai-overviews-logic";
import { normalizeDomain } from "@/lib/dataforseo/domain";
import { loadVisibilitySite } from "./service";

export type AiOverviewsResponse = AiOverviewsData & { site: { domain: string }; windowWeeks: number; competitorsTracked: number };

const MAX_CHECKS = 20_000;

/**
 * Lit les relevés de positions déjà stockés (mots-clés suivis du site, 26 dernières semaines) : aucun appel externe, aucune
 * écriture. Le JSON `results` n'est pas lu. Un site archivé reste lisible ; site inconnu -> 404 (VisibilityHttpError).
 */
export async function getAiOverviews(siteId: string, now: Date = new Date()): Promise<AiOverviewsResponse> {
  const site = await loadVisibilitySite(siteId);
  const [keywords, competitorRows] = await Promise.all([
    prisma.seoKeyword.findMany({ where: { seoSiteId: siteId, status: "TRACKED" }, select: { id: true, query: true } }),
    prisma.siteCompetitor.findMany({ where: { siteId }, select: { domain: true } }),
  ]);
  const queries = new Map(keywords.map((k) => [k.id, k.query]));
  const rows =
    keywords.length === 0
      ? []
      : await prisma.seoRankCheck.findMany({
          where: { siteId, keywordId: { in: [...queries.keys()] }, weekStart: { gte: windowStart(now) }, ...READABLE_CHECK },
          orderBy: [{ weekStart: "desc" }, { id: "desc" }],
          take: MAX_CHECKS,
          select: { keywordId: true, device: true, weekStart: true, features: true, ownFeatures: true, featureHolders: true },
        });
  const checks: OverviewCheck[] = rows.map((r) => ({
    keywordId: r.keywordId,
    query: queries.get(r.keywordId) ?? "",
    device: r.device,
    weekStart: r.weekStart,
    features: parseSerpFeatures(r.features),
    ownFeatures: parseSerpFeatures(r.ownFeatures),
    featureHolders: parseFeatureHolders(r.featureHolders),
  }));
  const competitorDomains = competitorRows.map((c) => normalizeDomain(c.domain)).filter(Boolean);
  const data = buildAiOverviews({ checks, siteDomain: site.domain, competitorDomains });
  return { ...data, site: { domain: normalizeDomain(site.domain) }, windowWeeks: 26, competitorsTracked: new Set(competitorDomains).size };
}
