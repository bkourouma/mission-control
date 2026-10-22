/**
 * Marqueurs de réalisation des courbes d'un site : les tâches « Fait » de l'intervalle.
 *  - GET `?from=AAAA-MM-JJ&to=AAAA-MM-JJ` (obligatoires) → `{ markers }` ; 400 si une date manque, est invalide ou si l'intervalle est inversé ou trop long.
 */
import { loadTaskMarkers } from "@/lib/seo/actions/markers";
import { requiredParam } from "@/lib/seo/audit/score-route";
import { jsonNoStore, keywordRoute } from "@/lib/seo/keywords-research/route-helpers";
import { loadActionsSite } from "../_route";

export const dynamic = "force-dynamic";

export const GET = keywordRoute(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/actions/marqueurs">) => {
  const { siteId } = await ctx.params;
  const site = await loadActionsSite(siteId);
  const sp = new URL(req.url).searchParams;
  const from = requiredParam(sp, "from");
  const to = requiredParam(sp, "to");
  return jsonNoStore({ markers: await loadTaskMarkers(site.id, from, to) });
});
