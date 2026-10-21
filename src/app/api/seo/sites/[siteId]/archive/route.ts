import type { NextRequest } from "next/server";
import { apiHandler, readJson } from "@/lib/http";
import { setSiteArchived } from "@/lib/seo/sites";
import { archiveSchema } from "@/lib/seo/sites-schemas";

export const dynamic = "force-dynamic";

/** Archive ({"archived":true}) ou désarchive ({"archived":false}) un site. */
export const POST = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/sites/[siteId]/archive">) => {
  const { siteId } = await ctx.params;
  const { archived } = archiveSchema.parse(await readJson(req));
  return Response.json(await setSiteArchived(siteId, archived));
});
