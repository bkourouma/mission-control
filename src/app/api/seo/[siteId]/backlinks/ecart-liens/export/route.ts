import { csvResponse } from "@/app/api/seo/[siteId]/audit/export/csv";
import { defaultBacklinksDeps } from "@/lib/seo/backlinks/deps";
import { getLinkGapExport } from "@/lib/seo/backlinks/link-gap-service";
import { keywordRoute, loadKeywordSite } from "@/lib/seo/keywords-research/route-helpers";

export const dynamic = "force-dynamic";

/** Export CSV de l'écart de liens, relu dans le cache. Ne lance JAMAIS d'appel facturé ; 409 `no_data` sans données. */
export const GET = keywordRoute(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/backlinks/ecart-liens/export">) => {
  const { siteId } = await ctx.params;
  const site = await loadKeywordSite(siteId);
  const { filename, csv } = await getLinkGapExport(defaultBacklinksDeps(), site);
  return csvResponse(csv, filename);
});
