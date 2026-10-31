import type { AutopilotStatusReport as ReportRow } from "@/generated/prisma/client";
import { parseReportData, normalizePublishState, safeHttpUrl } from "@/components/seo/autopilote/etat-des-lieux/logic";
import type { PublishDto, ReportDetailDto, ReportListItemDto } from "@/components/seo/autopilote/etat-des-lieux/types";
import { prisma } from "@/lib/db";
import { maskAndClip } from "@/lib/seo/superviseur/masque";

/** Lecture des états des lieux d'un site et conversion en DTO : seuls les champs affichés sortent, les textes sont re-masqués. */

const ERROR_MAX_CHARS = 500;
const MARKDOWN_MAX_CHARS = 200_000;
export const HISTORY_DEFAULT_LIMIT = 52;
export const HISTORY_MAX_LIMIT = 200;

export async function findSite(siteId: string) {
  return prisma.site.findUnique({ where: { id: siteId }, select: { id: true, name: true, domain: true } });
}

export function toPublishDto(r: Pick<ReportRow, "publishState" | "publishPrUrl" | "publishError" | "publishedAt">): PublishDto {
  return {
    state: normalizePublishState(r.publishState),
    prUrl: safeHttpUrl(r.publishPrUrl),
    error: r.publishError ? maskAndClip(r.publishError, ERROR_MAX_CHARS) : null,
    publishedAt: r.publishedAt ? r.publishedAt.toISOString() : null,
  };
}

const LIST_SELECT = { weekKey: true, generatedAt: true, fileName: true, publishState: true, publishPrUrl: true, publishError: true, publishedAt: true } as const;

/** Historique du site, du plus récent au plus ancien. Ni le JSON des chiffres ni le Markdown ne sont lus. */
export async function listReports(siteId: string, limit = HISTORY_DEFAULT_LIMIT): Promise<ReportListItemDto[]> {
  const rows = await prisma.autopilotStatusReport.findMany({
    where: { siteId },
    orderBy: [{ generatedAt: "desc" }, { weekKey: "desc" }],
    take: Math.min(Math.max(1, Math.floor(limit)), HISTORY_MAX_LIMIT),
    select: LIST_SELECT,
  });
  return rows.map((r) => ({ weekKey: r.weekKey, generatedAt: r.generatedAt.toISOString(), fileName: r.fileName, publish: toPublishDto(r) }));
}

export function toDetailDto(r: ReportRow): ReportDetailDto {
  return {
    siteId: r.siteId,
    weekKey: r.weekKey,
    generatedAt: r.generatedAt.toISOString(),
    fileName: r.fileName,
    publish: toPublishDto(r),
    report: parseReportData(r.data, maskAndClip),
    markdown: maskAndClip(r.markdown, MARKDOWN_MAX_CHARS),
  };
}

/** Un état des lieux complet (Markdown compris), ou null. Sans `weekKey` : le plus récent. */
export async function findReport(siteId: string, weekKey?: string): Promise<ReportDetailDto | null> {
  const row = weekKey
    ? await prisma.autopilotStatusReport.findUnique({ where: { siteId_weekKey: { siteId, weekKey } } })
    : await prisma.autopilotStatusReport.findFirst({ where: { siteId }, orderBy: [{ generatedAt: "desc" }, { weekKey: "desc" }] });
  return row ? toDetailDto(row) : null;
}
