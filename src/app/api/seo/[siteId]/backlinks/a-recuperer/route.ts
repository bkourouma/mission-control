import { csvResponse } from "@/app/api/seo/[siteId]/audit/export/csv";
import { defaultBacklinksDeps } from "@/lib/seo/backlinks/deps";
import { getReclaimReport } from "@/lib/seo/backlinks/reclaim-data";
import { reclaimCsv, reclaimExportFilename } from "@/lib/seo/backlinks/reclaim-export";
import { jsonNoStore, keywordRoute, loadKeywordSite } from "@/lib/seo/keywords-research/route-helpers";

export const dynamic = "force-dynamic";

/**
 * Liens à récupérer : backlinks dont la page cible n'existe plus (dernier audit terminé ou indication du fournisseur),
 * avec la page proche proposée et la règle de redirection 301. Lecture seule : ne lance JAMAIS d'appel facturé.
 * `?format=csv` renvoie le même contenu en fichier CSV.
 */
export const GET = keywordRoute(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/backlinks/a-recuperer">) => {
  const { siteId } = await ctx.params;
  const site = await loadKeywordSite(siteId);
  const deps = defaultBacklinksDeps();
  const report = await getReclaimReport({ prisma: deps.prisma, cache: deps.cache }, site);
  if (new URL(req.url).searchParams.get("format") === "csv") {
    const now = deps.now ? deps.now() : new Date();
    return csvResponse(reclaimCsv(report.items), reclaimExportFilename(site.domain, now));
  }
  return jsonNoStore(report);
});
