import { prisma } from "@/lib/db";
import { redactSecrets } from "@/lib/claude-run-events";
import type { ActionRun } from "@/lib/seo/superviseur/journal";
import type { Recommendation } from "@/lib/seo/superviseur/types";
import type { ActionRunDto, RecommendationDto, SiteRefDto } from "@/components/seo/superviseur/types";

/** Conversions vers les DTO JSON de l'écran (dates en texte ISO, site joint, secrets masqués à la lecture). */

interface SiteRow {
  id: string;
  name: string;
  domain: string;
  archivedAt: Date | null;
}

const SITE_SELECT = { id: true, name: true, domain: true, archivedAt: true } as const;

export const toSiteRef = (s: SiteRow): SiteRefDto => ({ id: s.id, name: s.name, domain: s.domain, archived: s.archivedAt !== null });

/** Tous les sites (archivés compris), triés par nom. */
export async function listSiteRefs(): Promise<SiteRefDto[]> {
  const rows = await prisma.site.findMany({ select: SITE_SELECT, orderBy: { name: "asc" } });
  return rows.map(toSiteRef);
}

export function toRecommendationDto(r: Recommendation, sites: ReadonlyMap<string, SiteRefDto>): RecommendationDto {
  return {
    ...r,
    lastError: r.lastError === null || r.lastError === undefined ? r.lastError : redactSecrets(r.lastError),
    dismissReason: r.dismissReason === null || r.dismissReason === undefined ? r.dismissReason : redactSecrets(r.dismissReason),
    integrationBranch: r.integrationBranch ?? null,
    firstSeenAt: r.firstSeenAt.toISOString(),
    lastSeenAt: r.lastSeenAt.toISOString(),
    decidedAt: r.decidedAt ? r.decidedAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    site: sites.get(r.siteId) ?? null,
  };
}

/** Variante pour une seule recommandation : va chercher son site. */
export async function toRecommendationDtoAvecSite(r: Recommendation): Promise<RecommendationDto> {
  const row = await prisma.site.findUnique({ where: { id: r.siteId }, select: SITE_SELECT });
  return toRecommendationDto(r, new Map(row ? [[row.id, toSiteRef(row)]] : []));
}

export function toActionRunDto(r: ActionRun): ActionRunDto {
  return {
    id: r.id,
    recommendationId: r.recommendationId,
    kind: r.kind,
    status: r.status,
    startedAt: r.startedAt.toISOString(),
    finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
    log: redactSecrets(r.log),
    costUsd: r.costUsd,
  };
}
