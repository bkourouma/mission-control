/**
 * Preuves enregistrées d'un site (dernier audit, alertes ouvertes, relevés d'originalité) pour un ensemble de pages.
 *
 * Une liste de 50 PR porte sur quelques pages d'un même site : tout est lu UNE fois par site, et filtré sur les pages utiles, au lieu
 * de parcourir les milliers de pages de l'audit à chaque PR. Lecture seule.
 */
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { normalizeHost } from "@/lib/search";
import { allowedHostsForSite } from "./preflight";
import type { PreflightSite } from "./types";
import { pageUrlParts, type PageUrlParts } from "./url-compare";

/** Documents rédigés examinés au plus pour retrouver celui d'une page. */
const MAX_ORIGINALITY_DOCUMENTS = 500;

export function siteOriginOf(site: PreflightSite): string {
  return `https://${normalizeHost(site.domain) || "site.invalid"}/`;
}

/** Même page pour ce site : même chemin et mêmes paramètres, sur le même hôte ou sur deux hôtes autorisés. */
function sameSitePage(a: PageUrlParts, b: PageUrlParts, allowedHosts: ReadonlySet<string>): boolean {
  if (a.path !== b.path || a.search !== b.search) return false;
  return a.host === b.host || (allowedHosts.has(a.host) && allowedHosts.has(b.host));
}

/**
 * Comparaison robuste d'une URL candidate avec `targetUrl` pour un site donné : tolère les variations de barre finale, de protocole
 * http/https, de `www.`, de paramètres de suivi (`utm_*`, `gclid`, `fbclid`) et d'alias de domaine autorisés.
 */
export function urlsMatchForSite(
  candidateRaw: string,
  targetUrl: string,
  primaryOrigin: string,
  allowedHosts: ReadonlySet<string>,
): boolean {
  const a = pageUrlParts(candidateRaw, primaryOrigin);
  const b = pageUrlParts(targetUrl, primaryOrigin);
  return Boolean(candidateRaw.trim()) && a !== null && b !== null && sameSitePage(a, b, allowedHosts);
}

interface AuditPageRow {
  id: number | bigint;
  url: string;
  finalUrl: string | null;
}

/** Pages de l'audit correspondant à chaque adresse (insensible au protocole, `www.`, slash final, alias), en un seul parcours. */
async function findAuditPageIds(
  auditId: string,
  targets: ReadonlyMap<string, PageUrlParts | null>,
  primaryOrigin: string,
  allowedHosts: ReadonlySet<string>,
): Promise<Map<string, Set<number>>> {
  const found = new Map<string, Set<number>>();
  const wanted = [...targets].flatMap(([url, parts]) => (parts ? [{ url, parts }] : []));
  if (wanted.length === 0) return found;

  const conditions: Prisma.Sql[] = [];
  for (const path of new Set(wanted.map((w) => w.parts.path.toLowerCase()))) {
    if (path !== "/") {
      conditions.push(Prisma.sql`instr(lower("url"), ${path}) > 0 OR instr(lower(coalesce("finalUrl", '')), ${path}) > 0`);
      continue;
    }
    const roots = wanted.filter((w) => w.parts.path === "/");
    const maxHostLen = Math.max(...[...allowedHosts].map((h) => h.length), ...roots.map((w) => w.parts.host.length), 1);
    const maxSearchLen = Math.max(...roots.map((w) => w.parts.search.length));
    const maxRootLen = "https://www.".length + maxHostLen + ":65535/".length + maxSearchLen + 16;
    conditions.push(Prisma.sql`length("url") <= ${maxRootLen} OR ("finalUrl" IS NOT NULL AND length("finalUrl") <= ${maxRootLen})`);
  }
  const rows = await prisma.$queryRaw<AuditPageRow[]>`
    SELECT id, url, finalUrl FROM "AuditPage"
    WHERE "auditId" = ${auditId} AND (${Prisma.join(conditions, " OR ")})
  `;

  for (const row of rows) {
    const candidates = [pageUrlParts(row.url, primaryOrigin), row.finalUrl === null ? null : pageUrlParts(row.finalUrl, primaryOrigin)];
    for (const { url, parts } of wanted) {
      if (!candidates.some((c) => c !== null && sameSitePage(c, parts, allowedHosts))) continue;
      const ids = found.get(url) ?? new Set<number>();
      ids.add(Number(row.id));
      found.set(url, ids);
    }
  }
  return found;
}

/** Lit en une fois les preuves du site utiles aux pages `targetUrls` (adresses absolues de production). */
export async function loadSiteEvidence(site: PreflightSite & { id: string }, targetUrls: readonly string[], domainAliases?: readonly string[]) {
  const primaryOrigin = siteOriginOf(site);
  const allowedHosts = allowedHostsForSite(site, domainAliases);
  const targets = new Map(targetUrls.map((url) => [url, pageUrlParts(url, primaryOrigin)]));
  const slugs = [...new Set([...targets.values()].map((p) => p?.path.split("/").pop()).filter((s): s is string => Boolean(s)))];

  const [audit, alerts, documents] = await Promise.all([
    prisma.siteAudit.findFirst({
      where: { siteId: site.id, status: "SUCCESS", detailsPurgedAt: null },
      orderBy: [{ startedAt: "desc" }, { id: "desc" }],
      select: { id: true, queuedAt: true, startedAt: true, finishedAt: true },
    }),
    prisma.seoAlert.findMany({
      where: { siteId: site.id, status: { in: ["OPEN", "SEEN"] }, kind: { in: ["page_error", "new_blocking_issue"] } },
      select: { id: true, kind: true, subject: true, title: true, detail: true, lastSeenAt: true },
      orderBy: [{ lastSeenAt: "desc" }, { id: "asc" }],
    }),
    prisma.seoWritingDocument.findMany({
      where: {
        siteId: site.id,
        seoOriginalityRuns: { some: {} },
        OR: [{ sourceUrl: { not: null } }, ...(slugs.length > 0 ? [{ slug: { in: slugs } }] : [])],
      },
      select: { id: true, title: true, keyword: true, sourceUrl: true, slug: true },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      take: MAX_ORIGINALITY_DOCUMENTS,
    }),
  ]);

  const pageIds = audit ? await findAuditPageIds(audit.id, targets, primaryOrigin, allowedHosts) : new Map<string, Set<number>>();
  const allPageIds = [...new Set([...pageIds.values()].flatMap((ids) => [...ids]))];
  const [issues, structuredIssues] = audit
    ? await Promise.all([
        prisma.auditIssue.findMany({
          where: {
            auditId: audit.id,
            severity: { in: ["ERROR", "WARNING"] },
            OR: [{ pageId: null }, ...(allPageIds.length > 0 ? [{ pageId: { in: allPageIds } }] : [])],
          },
          select: { checkId: true, pageId: true, severity: true, page: { select: { url: true, statusCode: true } } },
          orderBy: { id: "asc" },
        }),
        allPageIds.length > 0
          ? prisma.auditStructuredIssue.findMany({
              where: { auditId: audit.id, pageId: { in: allPageIds }, severity: { in: ["error", "warning"] } },
              select: { pageId: true, type: true, property: true, severity: true, code: true, message: true, page: { select: { url: true } } },
              orderBy: { id: "asc" },
            })
          : [],
      ])
    : [[], []];

  return { siteId: site.id, audit, alerts, documents, pageIds, issues, structuredIssues, covers: (url: string): boolean => targets.has(url) };
}

export type SiteEvidence = Awaited<ReturnType<typeof loadSiteEvidence>>;
