/**
 * Idées du plan d'actions d'un site.
 *  - GET : liste filtrée (`type`, `status`, `priority`, `limit`) → `{ ideas, refreshed }`, priorité haute d'abord.
 *    Avant de lire, les idées sont actualisées si la dernière actualisation date de plus de 6 h (`refreshed` vaut alors true),
 *    sauf avec `?sans_actualisation=1` ou sur un site archivé (lecture seule).
 * Site inconnu : 404.
 */
import { refreshIdeasIfStale } from "@/lib/seo/actions/refresh";
import { listIdeas } from "@/lib/seo/actions/ideas";
import { IDEA_PRIORITIES, IDEA_STATUSES, IDEA_TYPES, ideaListQuerySchema } from "@/lib/seo/actions/types";
import { enumParam, intParam } from "@/lib/seo/audit/score-route";
import { jsonNoStore, keywordRoute } from "@/lib/seo/keywords-research/route-helpers";
import { loadActionsSite, parseFr } from "../_route";

export const dynamic = "force-dynamic";

export const GET = keywordRoute(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/actions/idees">) => {
  const { siteId } = await ctx.params;
  const site = await loadActionsSite(siteId);
  const sp = new URL(req.url).searchParams;
  const query = parseFr(ideaListQuerySchema, {
    type: enumParam(sp, "type", IDEA_TYPES),
    status: enumParam(sp, "status", IDEA_STATUSES),
    priority: enumParam(sp, "priority", IDEA_PRIORITIES),
    limit: intParam(sp, "limit", { min: 1, max: 200 }),
  });
  let refreshed = false;
  if (sp.get("sans_actualisation") !== "1" && !site.archivedAt) {
    refreshed = (await refreshIdeasIfStale(site.id)).ran;
  }
  return jsonNoStore({ ideas: await listIdeas(site.id, query), refreshed });
});
