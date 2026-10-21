import type { NextRequest } from "next/server";
import { apiHandler, readJson } from "@/lib/http";
import { keywordPatchSchema, removeSiteKeyword, updateSiteKeyword } from "@/lib/seo/site-keywords";

export const dynamic = "force-dynamic";

/** Modifie un mot-clé : statut, étiquettes, page cible, lieu et langue. */
export const PATCH = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/mots-cles/[keywordId]">) => {
  const { siteId, keywordId } = await ctx.params;
  const patch = keywordPatchSchema.parse(await readJson(req));
  return Response.json(await updateSiteKeyword(siteId, keywordId, patch));
});

/** Retire un mot-clé du suivi (statut « écarté ») : l'historique des relevés est conservé. */
export const DELETE = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/mots-cles/[keywordId]">) => {
  const { siteId, keywordId } = await ctx.params;
  return Response.json(await removeSiteKeyword(siteId, keywordId));
});
