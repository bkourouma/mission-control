/**
 * Une idée du plan d'actions.
 *  - GET   : l'idée → `{ idea }`.
 *  - PATCH : écarte (« DISMISSED ») ou rétablit (« NEW ») l'idée (corps `ideaStatusUpdateSchema`) → `{ idea }` ; 409 si elle est déjà une tâche.
 * Une idée d'un autre site est introuvable (404) ; un site archivé refuse les écritures (409).
 */
import { getIdea, setIdeaStatus } from "@/lib/seo/actions/ideas";
import { ideaStatusUpdateSchema } from "@/lib/seo/actions/types";
import { jsonNoStore, keywordRoute } from "@/lib/seo/keywords-research/route-helpers";
import { loadActionsSite, parseBody } from "../../_route";

export const dynamic = "force-dynamic";

export const GET = keywordRoute(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/actions/idees/[ideaId]">) => {
  const { siteId, ideaId } = await ctx.params;
  const site = await loadActionsSite(siteId);
  return jsonNoStore({ idea: await getIdea(site.id, ideaId) });
});

export const PATCH = keywordRoute(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/actions/idees/[ideaId]">) => {
  const { siteId, ideaId } = await ctx.params;
  const site = await loadActionsSite(siteId, { write: true });
  const { status } = await parseBody(req, ideaStatusUpdateSchema);
  return jsonNoStore({ idea: await setIdeaStatus(site.id, ideaId, status) });
});
