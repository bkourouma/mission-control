import { visibilityHandler } from "@/lib/seo/ai-visibility/route-kit";
import { getQuote } from "@/lib/seo/ai-visibility/service";
import { json } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";

/** Devis d'un relevé : `VisibilityQuoteDto` (`block` dit pourquoi il ne peut pas partir). Rien n'est facturé. Refus : 404 site inconnu. */
export const GET = visibilityHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/visibilite-ia/devis">) => {
  const { siteId } = await ctx.params;
  return json(await getQuote(siteId));
});
