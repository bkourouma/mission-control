import { getAiOverviews } from "@/lib/seo/ai-visibility/ai-overviews";
import { visibilityHandler } from "@/lib/seo/ai-visibility/route-kit";
import { json } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ siteId: string }> };

/**
 * Aperçus générés par l'IA (« AI Overviews ») relevés dans le suivi de positions : mots-clés concernés, site cité ou non,
 * concurrents suivis cités, évolution par semaine. Lecture seule, aucun appel externe, aucun coût. Refus : 404 site inconnu.
 * Un site archivé reste lisible.
 */
export const GET = visibilityHandler(async (_req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  return json(await getAiOverviews(siteId));
});
