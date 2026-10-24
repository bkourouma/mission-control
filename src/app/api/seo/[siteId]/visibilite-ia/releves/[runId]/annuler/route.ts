import { visibilityHandler } from "@/lib/seo/ai-visibility/route-kit";
import { cancelRun } from "@/lib/seo/ai-visibility/service";
import { json } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";

/**
 * Annule un relevé en cours : 200 `{ run }` (relevé arrêté, reprenable).
 * Refus : 404 site ou relevé inconnu (un relevé d'un autre site est inconnu), 409 `run_not_running` si le relevé n'est pas actif.
 */
export const POST = visibilityHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/visibilite-ia/releves/[runId]/annuler">) => {
  const { siteId, runId } = await ctx.params;
  return json({ run: await cancelRun(siteId, runId) });
});
