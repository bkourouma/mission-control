import { createPromptSchema } from "@/lib/seo/ai-visibility/prompts";
import { visibilityHandler } from "@/lib/seo/ai-visibility/route-kit";
import { createPrompt, listPrompts, loadVisibilitySite } from "@/lib/seo/ai-visibility/service";
import { json, readBody } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";

/** Invites du site : `{ prompts }`. Refus : 404 site inconnu. */
export const GET = visibilityHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/visibilite-ia/invites">) => {
  const { siteId } = await ctx.params;
  await loadVisibilitySite(siteId);
  return json({ prompts: await listPrompts(siteId) });
});

/** Ajoute une invite (corps `{ text }`) : 201 `{ prompt }`. Refus : 400 texte invalide, 404 site inconnu, 409 `site_archived`, `duplicate_prompt`, `prompts_full`. */
export const POST = visibilityHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/visibilite-ia/invites">) => {
  const { siteId } = await ctx.params;
  await loadVisibilitySite(siteId);
  const input = await readBody(req, createPromptSchema);
  return json({ prompt: await createPrompt(siteId, input) }, 201);
});
