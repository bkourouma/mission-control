/**
 * Actualisation forcée des idées d'un site.
 *  - POST : corps vide accepté → 200 `{ summary, ideas }` (`ideas` : toutes les idées du site, comme un GET sans filtre).
 * Site inconnu : 404 ; site archivé : 409.
 */
import { listIdeas } from "@/lib/seo/actions/ideas";
import { refreshIdeas } from "@/lib/seo/actions/refresh";
import { ideaListQuerySchema } from "@/lib/seo/actions/types";
import { jsonNoStore, keywordRoute } from "@/lib/seo/keywords-research/route-helpers";
import { loadActionsSite, parseFr } from "../../_route";

export const dynamic = "force-dynamic";

export const POST = keywordRoute(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/actions/idees/actualiser">) => {
  const { siteId } = await ctx.params;
  const site = await loadActionsSite(siteId, { write: true });
  const summary = await refreshIdeas(site.id);
  const ideas = await listIdeas(site.id, parseFr(ideaListQuerySchema, {}));
  return jsonNoStore({ summary, ideas });
});
