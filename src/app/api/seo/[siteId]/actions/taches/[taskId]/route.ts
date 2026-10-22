/**
 * Une tâche du plan d'actions.
 *  - GET    : la tâche → `{ task }`.
 *  - PATCH  : modification partielle (corps `taskUpdateSchema`) → `{ task }` ; `completedAt` est posé au passage à « DONE » et effacé à la réouverture.
 *  - DELETE : supprime la tâche → `{ deleted: true }`.
 * Une tâche d'un autre site est introuvable (404) ; un site archivé refuse les écritures (409).
 */
import { deleteTask, getTask, updateTask } from "@/lib/seo/actions/tasks";
import { taskUpdateSchema } from "@/lib/seo/actions/types";
import { jsonNoStore, keywordRoute } from "@/lib/seo/keywords-research/route-helpers";
import { loadActionsSite, parseBody } from "../../_route";

export const dynamic = "force-dynamic";

export const GET = keywordRoute(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/actions/taches/[taskId]">) => {
  const { siteId, taskId } = await ctx.params;
  const site = await loadActionsSite(siteId);
  return jsonNoStore({ task: await getTask(site.id, taskId) });
});

export const PATCH = keywordRoute(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/actions/taches/[taskId]">) => {
  const { siteId, taskId } = await ctx.params;
  const site = await loadActionsSite(siteId, { write: true });
  const input = await parseBody(req, taskUpdateSchema);
  return jsonNoStore({ task: await updateTask(site.id, taskId, input) });
});

export const DELETE = keywordRoute(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/actions/taches/[taskId]">) => {
  const { siteId, taskId } = await ctx.params;
  const site = await loadActionsSite(siteId, { write: true });
  await deleteTask(site.id, taskId);
  return jsonNoStore({ deleted: true });
});
