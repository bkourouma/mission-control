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
  /**
   * Création d'un article de blog sur un sujet du profil du site : une demande mesurée n'est pas exigée
   * (le sujet vient du profil validé, pas d'une page à justifier). Reste exigé : faits métier validés,
   * inventaire complet et aucune page existante sur l'intention.
   */
  demandOptional?: boolean;
}

export interface EditorialDecisionOptions {
  /** Article de blog nouveau (profil du site) : voir `EditorialOpportunity.demandOptional`. */
  blogCreation?: boolean;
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
  if (input.coverageGap && input.demandOptional)
    return {
      action: "CREATE",
      reason: "Sujet du profil du site, inventaire complet et aucune page correspondante",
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
import { READABLE_CHECK } from "@/lib/seo/rank-measure";
import { prisma } from "@/lib/db";
import { getValidatedBusinessFacts } from "./connaissances";
import { locationCodeForCountry } from "@/lib/dataforseo/locations";
const normalizeIntent = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
const matchesIntent = (text: string, keyword: string) => {
  const haystack = normalizeIntent(text),
    needle = normalizeIntent(keyword);
  const words = needle.split(" ").filter((word) => word.length > 2);
  return Boolean(
    needle &&
      (haystack.includes(needle) ||
        (words.length > 0 &&
          words.every((word) => haystack.split(" ").includes(word)))),
  );
};

export async function getEditorialDecision(
  siteId: string,
  keyword: string,
  now = new Date(),
  options: EditorialDecisionOptions = {},
) {
  const blogCreation = options.blogCreation === true;
  const site = await prisma.site.findUnique({
    where: { id: siteId },
    select: {
      country: true,
      language: true,
      domain: true,
      umamiWebsiteId: true,
    },
  });
  const locationCode = site ? locationCodeForCountry(site.country) : null;
  const since = new Date(now.getTime() - 14 * 86400_000)
    .toISOString()
    .slice(0, 10);
  const [allRows, ranks, facts, metric, audit, configuredKeywords] =
    await Promise.all([
      prisma.gscRow.findMany({
        where: {
          siteId,
          date: { gte: since, lte: now.toISOString().slice(0, 10) },
        },
        take: 2000,
        orderBy: { date: "desc" },
      }),
      prisma.seoRankCheck.findMany({
        where: {
          siteId, ...READABLE_CHECK,
          keyword: { query: keyword },
          checkedAt: {
            gte: new Date(now.getTime() - 14 * 86400_000),
            lte: now,
          },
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
          finishedAt: {
            gte: new Date(now.getTime() - 14 * 86400_000),
            lte: now,
          },
        },
        orderBy: { finishedAt: "desc" },
        include: { pages: { take: 501 } },
      }),
      prisma.seoKeyword.findMany({
        where: {
          OR: [
            { seoSiteId: siteId },
            { siteId },
            ...(site?.umamiWebsiteId ? [{ siteId: site.umamiWebsiteId }] : []),
          ],
          page: { not: null },
        },
        select: { query: true, page: true },
        take: 500,
      }),
    ]);
  const rows = allRows.filter((row) => matchesIntent(row.query, keyword));
  const relevantPages =
    audit?.pages.filter((page) =>
      matchesIntent(
        [page.title, page.h1, page.metaDescription].filter(Boolean).join(" "),
        keyword,
      ),
    ) ?? [];
  const ownPage = (raw: string) => {
    try {
      const url = new URL(raw, site ? `https://${site.domain}/` : undefined);
      return site &&
        url.protocol === "https:" &&
        !url.username &&
        !url.password &&
        !url.search &&
        url.hostname.replace(/^www\./, "") === site.domain.replace(/^www\./, "")
        ? url.href
        : null;
    } catch {
      return null;
    }
  };
  const impressionsByPage = new Map<string, number>();
  for (const row of rows) {
    const url = ownPage(row.page);
    if (url)
      impressionsByPage.set(
        url,
        (impressionsByPage.get(url) ?? 0) + row.impressions,
      );
  }
  const urls = [
    ...new Set(
      [
        ...rows.map((row) => row.page),
        ...ranks
          .map((rank) => rank.url)
          .filter((url): url is string => Boolean(url)),
        ...relevantPages.map((page) => page.finalUrl ?? page.url),
        ...configuredKeywords
          .filter((row) => matchesIntent(row.query, keyword))
          .map((row) => row.page!)
          .filter(Boolean),
      ]
        .map(ownPage)
        .filter((url): url is string => Boolean(url)),
    ),
  ].sort(
    (a, b) => (impressionsByPage.get(b) ?? 0) - (impressionsByPage.get(a) ?? 0),
  );
  const impressions = rows.reduce((total, row) => total + row.impressions, 0);
  let inventoryLimit = 500;
  let inventorySettingsValid = true;
  try {
    const settings = JSON.parse(audit?.settingsSnapshot ?? "{}");
    if (typeof settings.maxPages === "number")
      inventoryLimit = settings.maxPages;
  } catch {
    inventorySettingsValid = false;
  }
  const inventoryComplete = Boolean(
    inventorySettingsValid &&
      audit &&
      audit.pagesCrawled > 0 &&
      audit.pagesCrawled === audit.pagesDiscovered &&
      audit.pages.length === audit.pagesCrawled &&
      audit.pagesCrawled < inventoryLimit &&
      !audit.detailsPurgedAt &&
      audit.pages.every(
        (page) => page.statusCode === 200 && !page.blockedByRobots,
      ),
  );
  const coverageIntent = facts.find((fact) => {
    if (fact.kind !== "REFERENCE") return false;
    try {
      const gap = JSON.parse(fact.statement)?.editorialCoverageGap;
      return (
        gap &&
        normalizeIntent(gap.keyword ?? "") === normalizeIntent(keyword) &&
        gap.inventoryAuditId === audit?.id &&
        gap.confirmed === true
      );
    } catch {
      return false;
    }
  });
  let decision = planEditorialAction({
    existingUrls: urls,
    hasValidatedBusinessKnowledge: facts.some(
      (fact) => fact.kind !== "FORBIDDEN",
    ),
    evidenceFresh:
      rows.length > 0 ||
      ranks.length > 0 ||
      Boolean(audit && (metric || relevantPages.length)) ||
      (blogCreation && inventoryComplete),
    competingOwnPages: impressionsByPage.size > 1,
    internalLinksMissing: relevantPages.some((page) => page.inlinks === 0),
    coverageGap:
      inventoryComplete &&
      (Boolean(coverageIntent) || blogCreation) &&
      urls.length === 0,
    demandOptional: blogCreation,
    monthlyDemand: metric?.volume ?? (rows.length ? impressions : null),
  });
  let targetUrl: string | null = urls.length ? urls[0] : null;
  let sourceUrls: string[] = [];
  let mergeIntent: {
    factId: string;
    targetUrl: string;
    sourceUrls: string[];
    status: 308;
  } | null = null;
  if (decision.action === "MERGE") {
    // Cannibalisation is a signal, not an instruction to delete a page. The intended
    // destination must be a structured, explicitly validated business reference.
    for (const fact of facts.filter((item) => item.kind === "REFERENCE")) {
      try {
        const intent = JSON.parse(fact.statement)?.editorialMerge;
        const target =
          typeof intent?.targetUrl === "string"
            ? ownPage(intent.targetUrl)
            : null;
        const sources = Array.isArray(intent?.sourceUrls)
          ? intent.sourceUrls
              .map((value: unknown) =>
                typeof value === "string" ? ownPage(value) : null,
              )
              .filter((value: string | null): value is string => Boolean(value))
          : [];
        if (
          target &&
          urls.includes(target) &&
          sources.length > 0 &&
          sources.every(
            (url: string) => url !== target && urls.includes(url),
          ) &&
          intent.status === 308
        ) {
          mergeIntent = {
            factId: fact.id,
            targetUrl: target,
            sourceUrls: sources,
            status: 308,
          };
          targetUrl = target;
          sourceUrls = sources;
          break;
        }
      } catch {
        /* Natural-language claims never become routing instructions. */
      }
    }
    if (!mergeIntent)
      decision = {
        action: "WAIT",
        reason:
          "Cannibalisation observée ; intention de fusion et destination validées requises avant toute redirection.",
      };
  }
  if (decision.action === "INTERNAL_LINKS" && audit && targetUrl) {
    const sources = await prisma.auditPage.findMany({
      where: {
        auditId: audit.id,
        indexable: true,
        statusCode: 200,
        url: { not: targetUrl },
        title: { contains: keyword },
      },
      take: 10,
      select: { id: true, url: true },
    });
    for (const source of sources) {
      const url = ownPage(source.url);
      const existing = await prisma.auditLink.findFirst({
        where: { auditId: audit.id, fromPageId: source.id, toUrl: targetUrl },
        select: { id: true },
      });
      if (url && !existing) sourceUrls.push(url);
    }
    if (!sourceUrls.length)
      decision = {
        action: "WAIT",
        reason:
          "Page à mailler identifiée, mais aucune page source pertinente sans lien existant n’est encore prouvée.",
      };
  }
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
    targetUrl,
    sourceUrls,
    mergeIntent,
    evidence: {
      gscDates: [...new Set(rows.map((row) => row.date))],
      rankIds: ranks.map((row) => row.id),
      auditId: audit?.id ?? null,
      metricId: metric?.id ?? null,
      businessFactIds: facts
        .filter((fact) => fact.kind !== "FORBIDDEN")
        .map((fact) => fact.id),
      cannibalisationPages: [...impressionsByPage.keys()],
      ...(coverageIntent ? { coverageIntentFactId: coverageIntent.id } : {}),
      inventoryComplete,
    },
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
