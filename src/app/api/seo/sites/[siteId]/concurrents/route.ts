import type { NextRequest } from "next/server";
import { apiHandler, readJson } from "@/lib/http";
import { addCompetitor, listCompetitors } from "@/lib/seo/sites";
import { competitorCreateSchema } from "@/lib/seo/sites-schemas";

export const dynamic = "force-dynamic";

/** Les concurrents d'un site. */
export const GET = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/seo/sites/[siteId]/concurrents">) => {
  const { siteId } = await ctx.params;
  return Response.json(await listCompetitors(siteId));
});

/** Ajoute un concurrent. */
export const POST = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/sites/[siteId]/concurrents">) => {
  const { siteId } = await ctx.params;
  const input = competitorCreateSchema.parse(await readJson(req));
  return Response.json(await addCompetitor(siteId, input), { status: 201 });
});
