import { batchPromptsSchema } from "@/lib/seo/ai-visibility/prompts";
import { visibilityHandler } from "@/lib/seo/ai-visibility/route-kit";
import { createPromptsBatch, loadVisibilitySite } from "@/lib/seo/ai-visibility/service";
import { json, readBody } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";

/**
 * Ajoute en une fois des invites cochées (corps `{ prompts: [{ text, origin?, persona? }] }`, 50 au plus) : `ImportPromptsResult`
 * (doublons ignorés, dans la limite de la place restante). Refus : 400 corps invalide, 404 site inconnu, 409 `site_archived`.
 */
export const POST = visibilityHandler(async (req: Request, ctx: { params: Promise<{ siteId: string }> }) => {
  const { siteId } = await ctx.params;
  await loadVisibilitySite(siteId, { write: true });
  const input = await readBody(req, batchPromptsSchema);
  return json(await createPromptsBatch(siteId, input.prompts));
});
