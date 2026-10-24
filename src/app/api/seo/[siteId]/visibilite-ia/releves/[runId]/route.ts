import { visibilityHandler } from "@/lib/seo/ai-visibility/route-kit";
import { getRun } from "@/lib/seo/ai-visibility/service";
import { json } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";

/** État d'un relevé : `{ run }`. Refus : 404 site ou relevé inconnu (un relevé d'un autre site est inconnu). */
export const GET = visibilityHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/visibilite-ia/releves/[runId]">) => {
  const { siteId, runId } = await ctx.params;
  return json({ run: await getRun(siteId, runId) });
});
