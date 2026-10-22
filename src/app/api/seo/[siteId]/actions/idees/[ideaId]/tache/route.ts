/**
 * Transforme une idée en tâche.
 *  - POST : corps `ideaToTaskSchema` (responsable, échéance, priorité : tous facultatifs ; corps vide accepté) → 201 `{ task, idea }`.
 * Idée d'un autre site : 404 ; idée déjà transformée : 409 ; site archivé : 409.
 */
import { createTaskFromIdea } from "@/lib/seo/actions/tasks";
import { ideaToTaskSchema } from "@/lib/seo/actions/types";
import { readBoundedJson } from "@/lib/seo/audit/score-route";
import { jsonNoStore, keywordRoute } from "@/lib/seo/keywords-research/route-helpers";
import { ACTIONS_BODY_MAX_BYTES, loadActionsSite, parseFr } from "../../../_route";

export const dynamic = "force-dynamic";

export const POST = keywordRoute(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/actions/idees/[ideaId]/tache">) => {
  const { siteId, ideaId } = await ctx.params;
  const site = await loadActionsSite(siteId, { write: true });
  const options = parseFr(ideaToTaskSchema, await readBoundedJson(req, { allowEmpty: true, maxBytes: ACTIONS_BODY_MAX_BYTES }));
  return jsonNoStore(await createTaskFromIdea(site.id, ideaId, options), 201);
});
