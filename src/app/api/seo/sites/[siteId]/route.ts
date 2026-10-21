import type { NextRequest } from "next/server";
import { apiHandler, readJson } from "@/lib/http";
import { deleteSite, getSite, updateSite } from "@/lib/seo/sites";
import { sitePatchSchema } from "@/lib/seo/sites-schemas";

export const dynamic = "force-dynamic";

/** La fiche complète d'un site. */
export const GET = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/seo/sites/[siteId]">) => {
  const { siteId } = await ctx.params;
  return Response.json(await getSite(siteId));
});

/** Modifie un site (champs facultatifs). */
export const PATCH = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/sites/[siteId]">) => {
  const { siteId } = await ctx.params;
  const patch = sitePatchSchema.parse(await readJson(req));
  return Response.json(await updateSite(siteId, patch));
});

/** Supprime un site définitivement. */
export const DELETE = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/seo/sites/[siteId]">) => {
  const { siteId } = await ctx.params;
  await deleteSite(siteId);
  return new Response(null, { status: 204 });
});
