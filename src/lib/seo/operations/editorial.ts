export type EditorialDecision =
  | "ENRICH"
  | "MERGE"
  | "INTERNAL_LINKS"
  | "CREATE"
  | "WAIT";
export interface EditorialOpportunity {
  existingUrls: string[];
  hasValidatedBusinessKnowledge: boolean;
  evidenceFresh: boolean;
  competingOwnPages: boolean;
  internalLinksMissing: boolean;
  coverageGap: boolean;
  monthlyDemand: number | null;
}

/** L'existence d'une page et d'un besoin observable prime sur la cadence d'écriture. */
export function planEditorialAction(input: EditorialOpportunity): {
  action: EditorialDecision;
  reason: string;
} {
  if (!input.evidenceFresh || !input.hasValidatedBusinessKnowledge)
    return {
      action: "WAIT",
      reason: "Preuves fraîches et faits métier validés requis",
    };
  if (input.competingOwnPages && input.existingUrls.length > 1)
    return {
      action: "MERGE",
      reason:
        "Plusieurs pages du site répondent à la même intention : étudier fusion et redirections",
    };
  if (input.internalLinksMissing && input.existingUrls.length)
    return {
      action: "INTERNAL_LINKS",
      reason: "Renforcer les liens vers les pages déjà pertinentes",
    };
  if (input.existingUrls.length)
    return {
      action: "ENRICH",
      reason: "Enrichir la page existante avant de créer une page concurrente",
    };
  if (
    input.coverageGap &&
    input.monthlyDemand !== null &&
    input.monthlyDemand > 0
  )
    return {
      action: "CREATE",
      reason: "Besoin mesuré sans page correspondante",
    };
  return {
    action: "WAIT",
    reason: "Demande ou lacune de couverture insuffisamment documentée",
  };
}
import { prisma } from "@/lib/db";
import { getValidatedBusinessFacts } from "./connaissances";
import { locationCodeForCountry } from "@/lib/dataforseo/locations";

export async function getEditorialDecision(
  siteId: string,
  keyword: string,
  now = new Date(),
) {
  const site = await prisma.site.findUnique({
    where: { id: siteId },
    select: { country: true, language: true },
  });
  const locationCode = site ? locationCodeForCountry(site.country) : null;
  const since = new Date(now.getTime() - 14 * 86400_000)
    .toISOString()
    .slice(0, 10);
  const [rows, ranks, facts, metric, audit] = await Promise.all([
    prisma.gscRow.findMany({
      where: {
        siteId,
        query: keyword.toLocaleLowerCase().trim(),
        date: { gte: since },
      },
      take: 500,
      orderBy: { date: "desc" },
    }),
    prisma.seoRankCheck.findMany({
      where: {
        siteId,
        keyword: { query: keyword },
        checkedAt: { gte: new Date(now.getTime() - 14 * 86400_000) },
      },
      take: 10,
      orderBy: { checkedAt: "desc" },
    }),
    getValidatedBusinessFacts(siteId, now),
    locationCode && site
      ? prisma.seoKeywordMetric.findFirst({
          where: {
            query: keyword.toLocaleLowerCase().trim(),
            locationCode,
            languageCode: site.language,
            collectedAt: {
              gte: new Date(now.getTime() - 30 * 86400_000),
              lte: now,
            },
          },
          orderBy: { collectedAt: "desc" },
        })
      : Promise.resolve(null),
    prisma.siteAudit.findFirst({
      where: {
        siteId,
        status: "SUCCESS",
        finishedAt: { gte: new Date(now.getTime() - 14 * 86400_000), lte: now },
      },
      orderBy: { finishedAt: "desc" },
      include: { pages: { where: { title: { contains: keyword } }, take: 20 } },
    }),
  ]);
  const urls = [
    ...new Set([
      ...rows.map((row) => row.page),
      ...ranks
        .map((rank) => rank.url)
        .filter((url): url is string => Boolean(url)),
      ...(audit?.pages.map((page) => page.finalUrl ?? page.url) ?? []),
    ]),
  ];
  const impressions = rows.reduce((total, row) => total + row.impressions, 0);
  const decision = planEditorialAction({
    existingUrls: urls,
    hasValidatedBusinessKnowledge: facts.some(
      (fact) => fact.kind !== "FORBIDDEN",
    ),
    evidenceFresh:
      rows.length > 0 || ranks.length > 0 || Boolean(audit && metric),
    competingOwnPages: new Set(rows.map((row) => row.page)).size > 1,
    internalLinksMissing:
      audit?.pages.some((page) => page.inlinks === 0) ?? false,
    coverageGap: Boolean(audit) && urls.length === 0,
    monthlyDemand: metric?.volume ?? (rows.length ? impressions : null),
  });
  const timestamps = [
    ...rows.map((row) => Date.parse(row.date)),
    ...ranks.map((rank) => rank.checkedAt.getTime()),
    ...(audit?.finishedAt ? [audit.finishedAt.getTime()] : []),
    ...(metric ? [metric.collectedAt.getTime()] : []),
  ];
  return {
    ...decision,
    keyword,
    pages: urls,
    observedImpressions: impressions,
    source: rows.length
      ? "GSC"
      : ranks.length
        ? "POSITIONS"
        : audit
          ? "AUDIT_KEYWORD_METRICS"
          : null,
    observedAt: timestamps.length
      ? new Date(Math.max(...timestamps)).toISOString()
      : null,
  };
}
