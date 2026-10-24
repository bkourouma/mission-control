import { csvResponse } from "@/app/api/seo/[siteId]/audit/export/csv";
import { defaultBacklinksDeps } from "@/lib/seo/backlinks/deps";
import { getExport } from "@/lib/seo/backlinks/service";
import { keywordRoute, loadKeywordSite } from "@/lib/seo/keywords-research/route-helpers";
import { exportType } from "../params";

export const dynamic = "force-dynamic";

/**
 * Export CSV (`?type=domaines|liens|ancres|nouveaux-perdus|concurrents|evolution`), relu en base et dans le cache.
 * Ne lance JAMAIS d'appel facturé ; 409 `no_data` s'il n'y a rien à exporter.
 */
export const GET = keywordRoute(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/backlinks/export">) => {
  const { siteId } = await ctx.params;
  const site = await loadKeywordSite(siteId);
  const type = exportType(new URL(req.url).searchParams);
  const { filename, csv } = await getExport(defaultBacklinksDeps(), site, type);
  return csvResponse(csv, filename);
});
