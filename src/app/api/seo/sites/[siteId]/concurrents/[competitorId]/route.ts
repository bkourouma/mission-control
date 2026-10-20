import type { NextRequest } from "next/server";
import { apiHandler } from "@/lib/http";
import { removeCompetitor } from "@/lib/seo/sites";

export const dynamic = "force-dynamic";

/** Retire un concurrent d'un site. */
export const DELETE = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/seo/sites/[siteId]/concurrents/[competitorId]">) => {
  const { siteId, competitorId } = await ctx.params;
  await removeCompetitor(siteId, competitorId);
  return new Response(null, { status: 204 });
});
