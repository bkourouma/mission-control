import { updatePromptSchema } from "@/lib/seo/ai-visibility/prompts";
import { visibilityHandler } from "@/lib/seo/ai-visibility/route-kit";
import { deletePrompt, loadVisibilitySite, updatePrompt } from "@/lib/seo/ai-visibility/service";
import { json, readBody } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";

/** Modifie une invite (corps `{ text?, active? }`, au moins un champ) : `{ prompt }`. Refus : 400, 404 site ou invite inconnus, 409 `site_archived`, `duplicate_prompt`. */
export const PATCH = visibilityHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/visibilite-ia/invites/[promptId]">) => {
  const { siteId, promptId } = await ctx.params;
  await loadVisibilitySite(siteId);
  const patch = await readBody(req, updatePromptSchema);
  return json({ prompt: await updatePrompt(siteId, promptId, patch) });
});

/** Supprime une invite : `{ deleted: true }`. Les réponses déjà obtenues gardent son texte. Refus : 404 site ou invite inconnus, 409 `site_archived`. */
export const DELETE = visibilityHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/visibilite-ia/invites/[promptId]">) => {
  const { siteId, promptId } = await ctx.params;
  await deletePrompt(siteId, promptId);
  return json({ deleted: true });
});
