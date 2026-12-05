import { visibilityHandler } from "@/lib/seo/ai-visibility/route-kit";
import { suggestPrompts } from "@/lib/seo/ai-visibility/service";
import { json } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";

/**
 * Propose des invites (mots-clés suivis, concurrents, fiche du site) : `PromptSuggestionsDto`. N'écrit rien, n'appelle aucun modèle ;
 * l'ajout se fait ensuite par `POST invites/lot`. Refus : 404 site inconnu, 409 `site_archived`.
 */
export const POST = visibilityHandler(async (_req: Request, ctx: { params: Promise<{ siteId: string }> }) => {
  const { siteId } = await ctx.params;
  return json(await suggestPrompts(siteId));
});
