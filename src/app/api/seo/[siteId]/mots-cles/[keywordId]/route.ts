import type { NextRequest } from "next/server";
import { apiHandler, readJson } from "@/lib/http";
import { getSiteKeyword, keywordPatchSchema, removeSiteKeyword, updateSiteKeyword } from "@/lib/seo/site-keywords";

export const dynamic = "force-dynamic";

/** Un mot-clé du site, avec son lieu propre (`locationCode` / `locationLabel`, null = lieu du site) et le lieu du site. */
export const GET = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/mots-cles/[keywordId]">) => {
  const { siteId, keywordId } = await ctx.params;
  return Response.json(await getSiteKeyword(siteId, keywordId), { headers: { "Cache-Control": "no-store" } });
});

/** Modifie un mot-clé : statut, étiquettes, page cible, lieu, langue, ou ville (`city` : résolue côté serveur, vide = lieu du site). */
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
