import { apiHandler } from "@/lib/http";
import { jsonNoStore } from "@/lib/seo/audit/score-route";
import { verifyKeyFile } from "@/lib/seo/indexnow/service";

export const dynamic = "force-dynamic";

/** Vérifie que le fichier de clé est joignable et conforme (`IndexNowVerifyResult`). 404 site inconnu, 409 sans clé ou site archivé. */
export const POST = apiHandler(async (_req: Request, ctx: { params: Promise<{ siteId: string }> }) => {
  const { siteId } = await ctx.params;
  return jsonNoStore(await verifyKeyFile(siteId));
});
