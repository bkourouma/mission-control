/**
 * Effet mesuré des actions appliquées d'un site (vue « Ce qui a marché »).
 *  - GET → `{ actions, summary }` : par action, les mesures à J+7, J+28 et J+56 et un verdict prudent ; par type d'action, une synthèse.
 * Lecture seule, jamais mise en cache. Site inconnu : 404.
 */
import { apiHandler } from "@/lib/http";
import { loadEffectsBilan } from "@/lib/seo/operations/effets-bilan-service";
import { jsonNoStore } from "@/lib/seo/keywords-research/route-helpers";
import { loadActionsSite } from "../_route";

export const dynamic = "force-dynamic";

export const GET = apiHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/actions/effets">) => {
  const { siteId } = await ctx.params;
  const site = await loadActionsSite(siteId);
  return jsonNoStore(await loadEffectsBilan(site.id));
});
