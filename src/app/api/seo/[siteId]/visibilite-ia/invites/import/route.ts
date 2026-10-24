import { visibilityHandler } from "@/lib/seo/ai-visibility/route-kit";
import { importKeywordPrompts } from "@/lib/seo/ai-visibility/service";
import { json } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";

/** Transforme les mots-clés suivis du site en invites (sans doublon, dans la limite de place) : `ImportPromptsResult`. Refus : 404 site inconnu, 409 `site_archived`. */
export const POST = visibilityHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/visibilite-ia/invites/import">) => {
  const { siteId } = await ctx.params;
  return json(await importKeywordPrompts(siteId));
});
