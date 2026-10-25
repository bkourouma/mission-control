import type { NextRequest } from "next/server";
import { pageScanHandler } from "@/lib/seo/page-originality/errors";
import { getPageOriginality, parsePageListQuery } from "@/lib/seo/page-originality/service";
import { json } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";

/** Une analyse précise du site (mêmes paramètres et même forme que la liste). Ordre des contrôles : 404 (site, analyse), puis 400. */
export const GET = pageScanHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/originalite-pages/[scanId]">) => {
  const { siteId, scanId } = await ctx.params;
  const params = new URL(req.url).searchParams;
  return json(await getPageOriginality(siteId, { scanId, readQuery: () => parsePageListQuery(params) }));
});
