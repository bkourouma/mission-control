import { visibilityHandler } from "@/lib/seo/ai-visibility/route-kit";
import { getOverview } from "@/lib/seo/ai-visibility/service";
import { json } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";

/** Tout ce que lit l'écran « Visibilité IA » : `VisibilityOverviewDto`. Lecture seule, aucun appel au modèle. Refus : 404 site inconnu. */
export const GET = visibilityHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/visibilite-ia">) => {
  const { siteId } = await ctx.params;
  return json(await getOverview(siteId));
});
