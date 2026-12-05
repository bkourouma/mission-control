import { apiHandler } from "@/lib/http";
import { jsonNoStore } from "@/lib/seo/audit/score-route";
import { createOrRegenerateKey, deleteKey } from "@/lib/seo/indexnow/service";

export const dynamic = "force-dynamic";

/** Crée la clé IndexNow du site, ou la régénère. 404 site inconnu, 409 site archivé. */
export const POST = apiHandler(async (_req: Request, ctx: { params: Promise<{ siteId: string }> }) => {
  const { siteId } = await ctx.params;
  return jsonNoStore(await createOrRegenerateKey(siteId));
});

/** Supprime la clé IndexNow du site. 404 site inconnu, 409 site archivé. */
export const DELETE = apiHandler(async (_req: Request, ctx: { params: Promise<{ siteId: string }> }) => {
  const { siteId } = await ctx.params;
  return jsonNoStore(await deleteKey(siteId));
});
