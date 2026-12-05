/**
 * Service des idées du plan d'actions SEO (F9) pour UN site : lecture filtrée, détail, et écartement ou rétablissement d'une
 * idée. Toute requête filtre sur `siteId` : une idée d'un autre site est introuvable (404). Les idées sont créées et mises à
 * jour par `refresh.ts` ; la transformation en tâche est dans `tasks.ts`.
 */
import { prisma } from "@/lib/db";
import { HttpError, notFound } from "@/lib/http";
import { comparePriority } from "@/lib/seo/actions/idea-candidate";
import { loadOpportunityContext } from "@/lib/seo/actions/opportunity-context";
import { linkTasksToIdeas } from "@/lib/seo/actions/idea-task-link";
import { loadSiteDomain, toIdeaDto } from "@/lib/seo/actions/tasks";
import { ideaIndexationRank, type IdeaListQuery, type SeoIdeaDto } from "@/lib/seo/actions/types";

/** Nombre maximal de lignes lues avant le tri en mémoire (la priorité est un texte : high, medium, low). */
const MAX_ROWS_READ = 3000;

const ALREADY_TASKED = "Cette idée est déjà transformée en tâche.";

/**
 * Priorité haute d'abord (haute, moyenne, basse) ; dans une même priorité, score d'opportunité décroissant (idées sans score
 * calculé, `null`, en dernier), puis vue le plus récemment, puis identifiant (ordre stable).
 */
export function compareIdeas(a: SeoIdeaDto, b: SeoIdeaDto): number {
  const byPriority = comparePriority(a.priority, b.priority);
  if (byPriority !== 0) return byPriority;
  // Les idées « Faire indexer la page … » passent devant les autres de même priorité (l'accueil en premier).
  const byIndexation = ideaIndexationRank(a) - ideaIndexationRank(b);
  if (byIndexation !== 0) return byIndexation;
  const sa = a.opportunityScore;
  const sb = b.opportunityScore;
  if (sa !== sb) {
    if (sa === null) return 1;
    if (sb === null) return -1;
    return sb - sa;
  }
  return b.lastSeenAt.localeCompare(a.lastSeenAt) || a.id.localeCompare(b.id);
}

/** Sans filtre de statut, toutes les idées sont renvoyées (nouvelles, transformées en tâche, écartées). */
export async function listIdeas(siteId: string, query: IdeaListQuery): Promise<SeoIdeaDto[]> {
  const rows = await prisma.seoIdea.findMany({
    where: {
      siteId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.type ? { type: query.type } : {}),
      ...(query.priority ? { priority: query.priority } : {}),
    },
    take: MAX_ROWS_READ,
  });
  const [ctx, domain, links] = await Promise.all([loadOpportunityContext(siteId), loadSiteDomain(prisma, siteId), loadTaskLinks(siteId, rows)]);
  return rows
    .map((r) => ({ ...toIdeaDto(r, ctx, domain), taskId: links.get(r.id) ?? null }))
    .sort(compareIdeas)
    .slice(0, query.limit);
}

/** Tâche de chaque idée « transformée en tâche » de la liste (une seule lecture, aucune si aucune idée n'est transformée). */
async function loadTaskLinks(siteId: string, rows: readonly { id: string; dedupKey: string; status: string }[]): Promise<Map<string, string>> {
  if (!rows.some((r) => r.status === "TASKED")) return new Map();
  const tasks = await prisma.seoTask.findMany({
    where: { siteId, sourceKind: { in: ["idea", "audit_issue"] }, sourceId: { not: null } },
    select: { id: true, sourceKind: true, sourceId: true, status: true, createdAt: true },
    take: 2100,
  });
  return linkTasksToIdeas(rows, tasks);
}

export async function getIdea(siteId: string, ideaId: string): Promise<SeoIdeaDto> {
  const row = await prisma.seoIdea.findFirst({ where: { id: ideaId, siteId } });
  if (!row) throw notFound("Idée");
  const [ctx, domain, links] = await Promise.all([loadOpportunityContext(siteId), loadSiteDomain(prisma, siteId), loadTaskLinks(siteId, [row])]);
  return { ...toIdeaDto(row, ctx, domain), taskId: links.get(row.id) ?? null };
}

/**
 * Écarte une idée (« DISMISSED ») ou la rétablit (« NEW »). Une idée déjà transformée en tâche ne bouge plus (409) : sa tâche
 * porte la suite. Demander le statut qu'elle a déjà est sans effet.
 */
export async function setIdeaStatus(siteId: string, ideaId: string, status: "NEW" | "DISMISSED"): Promise<SeoIdeaDto> {
  const row = await prisma.seoIdea.findFirst({ where: { id: ideaId, siteId } });
  if (!row) throw notFound("Idée");
  if (row.status === "TASKED") throw new HttpError(409, ALREADY_TASKED);
  const [ctx, domain] = await Promise.all([loadOpportunityContext(siteId), loadSiteDomain(prisma, siteId)]);
  if (row.status === status) return toIdeaDto(row, ctx, domain);
  // Mise à jour conditionnelle : si l'idée vient d'être transformée en tâche entre-temps, rien n'est écrasé.
  const result = await prisma.seoIdea.updateMany({ where: { id: ideaId, siteId, status: { not: "TASKED" } }, data: { status } });
  if (result.count === 0) throw new HttpError(409, ALREADY_TASKED);
  const updated = await prisma.seoIdea.findFirst({ where: { id: ideaId, siteId } });
  if (!updated) throw notFound("Idée");
  return toIdeaDto(updated, ctx, domain);
}
