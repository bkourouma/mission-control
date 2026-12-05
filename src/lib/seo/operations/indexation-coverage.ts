import { prisma } from "@/lib/db";
import { notFound } from "@/lib/http";
import { extractHtml } from "../audit/crawl-html";
import { createUrlNormalizer } from "../audit/crawl-url";

const DAY = 86_400_000;
export const INDEXATION_COVERAGE_MAX_URLS = 30;
export const INSPECTION_FRESH_DAYS = 7;
const ROBOT_RETENTION_DAYS = 30;

export interface IndexationCoverageInput {
  domain: string;
  inspections: { result: string | null; finishedAt: Date | null }[];
  robots: { path: string; bot: string; count: number; lastAt: Date }[];
  audit: {
    finishedAt: Date | null;
    pages: {
      url: string;
      statusCode: number | null;
      robotsMeta: string | null;
      xRobotsTag: string | null;
    }[];
  } | null;
  now: Date;
}

export interface IndexationCoverageRow {
  url: string;
  path: string;
  indexedVerdict: string | null;
  /** Raison donnée par Google (« Explorée, actuellement non indexée ») ; null ou absent si inconnue. */
  indexedReason?: string | null;
  /** Adresse de référence (canonique) retenue par Google, puis celle déclarée par la page ; null ou absent si inconnue. */
  googleCanonical?: string | null;
  userCanonical?: string | null;
  indexedCrawlAt: string | null;
  inspectionAt: string | null;
  botLastAt: string | null;
  botCount: number;
  auditStatus: number | null;
  auditAt: string | null;
  auditNoindex: boolean | null;
  signals: string[];
  limitations: string[];
}

function sitePath(domain: string, raw: string): string | null {
  try {
    const url = new URL(raw, `https://${domain}/`);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.port ||
      url.hostname.replace(/^www\./, "") !==
        domain.toLowerCase().replace(/^www\./, "")
    )
      return null;
    return url.pathname;
  } catch {
    return null;
  }
}

function isoDate(raw: unknown): string | null {
  if (typeof raw !== "string" && !(raw instanceof Date)) return null;
  const at = new Date(raw);
  return Number.isFinite(at.getTime()) ? at.toISOString() : null;
}

function auditNoindex(
  page: NonNullable<IndexationCoverageInput["audit"]>["pages"][number],
): boolean {
  const escaped = (page.robotsMeta ?? "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;");
  return extractHtml({
    html: `<meta name="robots" content="${escaped}">`,
    pageUrl: page.url,
    headers: { "x-robots-tag": page.xRobotsTag ?? "" },
    normalize: createUrlNormalizer({ stripParams: [] }),
    inScope: () => false,
  }).noindex;
}

/** Observed joins by same-site path. Times remain separate and imply no causal relationship. */
export function buildIndexationCoverage(
  input: IndexationCoverageInput,
): IndexationCoverageRow[] {
  const inspections = new Map<
    string,
    {
      verdict: string | null;
      reason: string | null;
      googleCanonical: string | null;
      userCanonical: string | null;
      crawlAt: string | null;
      at: string;
    }
  >();
  for (const row of input.inspections) {
    let data: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(row.result ?? "null");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        continue;
      data = parsed as Record<string, unknown>;
    } catch {
      continue;
    }
    if (
      data.version !== "GOOGLE_INDEXED_SNAPSHOT" ||
      typeof data.url !== "string"
    )
      continue;
    const path = sitePath(input.domain, data.url);
    const at = isoDate(row.finishedAt) ?? isoDate(data.observedAt);
    if (!path || !at || Date.parse(at) > input.now.getTime() + 60_000) continue;
    if (
      inspections.has(path) &&
      Date.parse(inspections.get(path)!.at) >= Date.parse(at)
    )
      continue;
    inspections.set(path, {
      verdict:
        typeof data.verdict === "string" ? data.verdict.slice(0, 100) : null,
      reason:
        typeof data.coverageState === "string"
          ? data.coverageState.slice(0, 300)
          : null,
      googleCanonical:
        typeof data.googleCanonical === "string"
          ? data.googleCanonical.slice(0, 2000)
          : null,
      userCanonical:
        typeof data.userCanonical === "string"
          ? data.userCanonical.slice(0, 2000)
          : null,
      crawlAt: isoDate(data.lastCrawlTime),
      at,
    });
  }
  const robots = new Map<string, { at: string; count: number }>();
  for (const robot of input.robots) {
    const path = sitePath(input.domain, robot.path);
    const at = isoDate(robot.lastAt);
    if (
      !path ||
      !at ||
      robot.bot !== "GOOGLEBOT_VERIFIED" ||
      Date.parse(at) < input.now.getTime() - ROBOT_RETENTION_DAYS * DAY ||
      Date.parse(at) > input.now.getTime() + 60_000
    )
      continue;
    const old = robots.get(path);
    robots.set(path, {
      at: old && Date.parse(old.at) > Date.parse(at) ? old.at : at,
      count: (old?.count ?? 0) + Math.max(0, robot.count),
    });
  }
  const pages = new Map<
    string,
    NonNullable<IndexationCoverageInput["audit"]>["pages"][number]
  >();
  for (const page of input.audit?.pages ?? []) {
    const path = sitePath(input.domain, page.url);
    if (path && !pages.has(path)) pages.set(path, page);
  }
  const paths = [
    ...new Set([...inspections.keys(), ...robots.keys(), ...pages.keys()]),
  ].slice(0, INDEXATION_COVERAGE_MAX_URLS);
  return paths.map((path) => {
    const inspection = inspections.get(path);
    const bot = robots.get(path);
    const audit = pages.get(path);
    const signals: string[] = [];
    const limitations = [
      "Croisement par chemin du même site. Les variantes avec paramètres sont regroupées.",
      "L’inspection décrit la version indexée par Google et ne teste pas la page en direct. Les sources ont des dates distinctes.",
    ];
    const fresh =
      inspection &&
      input.now.getTime() - Date.parse(inspection.at) <=
        INSPECTION_FRESH_DAYS * DAY;
    if (!inspection) signals.push("INSPECTION_MISSING");
    else if (!fresh) signals.push("INSPECTION_STALE");
    if (!bot)
      limitations.push(
        "Aucun passage Googlebot vérifié connu sur les 30 derniers jours ne prouve pas l’absence d’exploration. La couverture dépend des journaux transmis.",
      );
    if (
      bot &&
      fresh &&
      ["FAIL", "NEUTRAL"].includes(inspection.verdict ?? "")
    ) {
      signals.push("BOT_OBSERVED_WITH_NON_INDEXED_SNAPSHOT");
      limitations.push(
        "Le passage observé et l’état de l’index ne permettent pas d’établir la cause de l’exclusion.",
      );
    }
    const noindex = audit ? auditNoindex(audit) : null;
    if (noindex) signals.push("AUDIT_NOINDEX_OBSERVED");
    if (
      audit?.statusCode !== null &&
      audit?.statusCode !== undefined &&
      audit.statusCode >= 400
    )
      signals.push("AUDIT_HTTP_ERROR");
    if (!audit) signals.push("AUDIT_PAGE_MISSING");
    else if (
      !input.audit?.finishedAt ||
      input.now.getTime() - input.audit.finishedAt.getTime() > 7 * DAY
    )
      signals.push("AUDIT_STALE");
    if (fresh && inspection.verdict === "PASS" && noindex) {
      signals.push("INDEXED_SNAPSHOT_AND_AUDIT_NOINDEX_DIFFER");
      limitations.push(
        "Un état indexé valide et un noindex d’audit peuvent correspondre à des versions ou dates différentes.",
      );
    }
    return {
      url: `https://${input.domain}${path}`,
      path,
      indexedVerdict: inspection?.verdict ?? null,
      indexedReason: inspection?.reason ?? null,
      googleCanonical: inspection?.googleCanonical ?? null,
      userCanonical: inspection?.userCanonical ?? null,
      indexedCrawlAt: inspection?.crawlAt ?? null,
      inspectionAt: inspection?.at ?? null,
      botLastAt: bot?.at ?? null,
      botCount: bot?.count ?? 0,
      auditStatus: audit?.statusCode ?? null,
      auditAt: audit ? isoDate(input.audit?.finishedAt) : null,
      auditNoindex: noindex,
      signals,
      limitations,
    };
  });
}

export async function getIndexationCoverage(
  siteId: string,
  now = new Date(),
): Promise<IndexationCoverageRow[]> {
  const site = await prisma.site.findFirst({
    where: { id: siteId, archivedAt: null },
    select: { domain: true },
  });
  if (!site) throw notFound("Site");
  const [inspections, robots, audit] = await Promise.all([
    prisma.seoCollectionJob.findMany({
      where: { siteId, kind: "URL_INSPECTION", status: "DONE" },
      select: { result: true, finishedAt: true },
      orderBy: { finishedAt: "desc" },
      take: 60,
    }),
    prisma.seoCollectionRobotDay.findMany({
      where: {
        siteId,
        day: {
          gte: new Date(now.getTime() - ROBOT_RETENTION_DAYS * DAY)
            .toISOString()
            .slice(0, 10),
        },
      },
      select: { path: true, bot: true, count: true, lastAt: true },
      orderBy: { lastAt: "desc" },
      take: 150,
    }),
    prisma.siteAudit.findFirst({
      where: { siteId, status: "SUCCESS" },
      select: { id: true, finishedAt: true },
      orderBy: { finishedAt: "desc" },
    }),
  ]);
  if (!audit)
    return buildIndexationCoverage({
      domain: site.domain,
      inspections,
      robots,
      audit: null,
      now,
    });
  const observedPaths = buildIndexationCoverage({
    domain: site.domain,
    inspections,
    robots,
    audit: null,
    now,
  }).map((row) => row.path);
  const select = {
    url: true,
    statusCode: true,
    robotsMeta: true,
    xRobotsTag: true,
  };
  // Look up the actual inspected/observed paths instead of mistaking an audit page outside a
  // truncated first page of results for an unexamined URL. Every lookup remains bounded to one row.
  const targeted = await Promise.all(
    observedPaths.map((path) => {
      const host = site.domain.replace(/^www\./, "");
      const urls = ["https:", "http:"].flatMap((protocol) =>
        [host, `www.${host}`].map((domain) => `${protocol}//${domain}${path}`),
      );
      return prisma.auditPage.findFirst({
        where: {
          auditId: audit.id,
          OR: urls.flatMap((url) => [
            { url },
            { url: { startsWith: url + "?" } },
          ]),
        },
        select,
        orderBy: { crawledAt: "desc" },
      });
    }),
  );
  const additional =
    observedPaths.length < INDEXATION_COVERAGE_MAX_URLS
      ? await prisma.auditPage.findMany({
          where: { auditId: audit.id },
          select,
          orderBy: { id: "asc" },
          take: INDEXATION_COVERAGE_MAX_URLS,
        })
      : [];
  const pages = [
    ...targeted.filter((p): p is NonNullable<typeof p> => p !== null),
    ...additional,
  ];
  return buildIndexationCoverage({
    domain: site.domain,
    inspections,
    robots,
    audit: { finishedAt: audit.finishedAt, pages },
    now,
  });
}
