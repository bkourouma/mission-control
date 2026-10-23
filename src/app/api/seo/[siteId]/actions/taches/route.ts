/**
 * Tâches du plan d'actions d'un site.
 *  - GET  : liste filtrée (`status`, `type`, `priority`, `limit`) → `{ tasks }`, non faites d'abord.
 *  - POST : crée une tâche (corps `taskCreateSchema`) → 201 `{ task }` ; 409 si le site a atteint la limite de tâches.
 * Site inconnu : 404 ; site archivé : lecture permise, écriture refusée (409).
 */
import { createTask, listTasks } from "@/lib/seo/actions/tasks";
import { TASK_PRIORITIES, TASK_STATUSES, TASK_TYPES, taskCreateSchema, taskListQuerySchema } from "@/lib/seo/actions/types";
import { enumParam, intParam } from "@/lib/seo/audit/score-route";
import { jsonNoStore, keywordRoute } from "@/lib/seo/keywords-research/route-helpers";
import { loadActionsSite, parseBody, parseFr } from "../_route";

export const dynamic = "force-dynamic";

export const GET = keywordRoute(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/actions/taches">) => {
  const { siteId } = await ctx.params;
  const site = await loadActionsSite(siteId);
  const sp = new URL(req.url).searchParams;
  const query = parseFr(taskListQuerySchema, {
    status: enumParam(sp, "status", TASK_STATUSES),
    type: enumParam(sp, "type", TASK_TYPES),
    priority: enumParam(sp, "priority", TASK_PRIORITIES),
    limit: intParam(sp, "limit", { min: 1, max: 500 }),
  });
  return jsonNoStore({ tasks: await listTasks(site.id, query) });
});

export const POST = keywordRoute(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/actions/taches">) => {
  const { siteId } = await ctx.params;
  const site = await loadActionsSite(siteId, { write: true });
  const input = await parseBody(req, taskCreateSchema);
  return jsonNoStore({ task: await createTask(site.id, input) }, 201);
});
