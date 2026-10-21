import type { NextRequest } from "next/server";
import { apiHandler } from "@/lib/http";
import { adoptOrphans } from "@/lib/seo/site-keywords";

export const dynamic = "force-dynamic";

/** Rattache à ce site les mots-clés hérités qui lui correspondent (sans Site jusqu'ici). */
export const POST = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/mots-cles/rattacher">) => {
  const { siteId } = await ctx.params;
  return Response.json(await adoptOrphans(siteId));
});
