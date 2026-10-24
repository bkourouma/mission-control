import type { NextRequest } from "next/server";
import { json, wordpressHandler } from "@/lib/seo/wordpress/route-kit";
import { getTerms } from "@/lib/seo/wordpress/service";

export const dynamic = "force-dynamic";

/** Catégories et étiquettes du WordPress relié (lues en direct). */
export const GET = wordpressHandler(async (_req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/wordpress/terms">) => {
  return json(await getTerms((await ctx.params).siteId));
});
