import { apiHandler } from "@/lib/http";
import { jsonNoStore } from "@/lib/seo/audit/score-route";
import { readIndexNow } from "@/lib/seo/indexnow/service";

export const dynamic = "force-dynamic";

/** État IndexNow du site : clé, consignes du fichier à déposer et 20 derniers envois (`IndexNowStateDto`). 404 si le site est inconnu. */
export const GET = apiHandler(async (_req: Request, ctx: { params: Promise<{ siteId: string }> }) => {
  const { siteId } = await ctx.params;
  return jsonNoStore(await readIndexNow(siteId));
});
