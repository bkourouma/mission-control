import { defaultBacklinksDeps } from "@/lib/seo/backlinks/deps";
import { getDiffPage } from "@/lib/seo/backlinks/service";
import { jsonNoStore, keywordRoute, loadKeywordSite } from "@/lib/seo/keywords-research/route-helpers";
import { diffParams } from "../params";

export const dynamic = "force-dynamic";

/** Nouveaux et perdus entre les deux derniers relevés (`?genre=liens|domaines&sens=nouveaux|perdus&page=&taille=`). Lecture seule. */
export const GET = keywordRoute(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/backlinks/ecarts">) => {
  const { siteId } = await ctx.params;
  const site = await loadKeywordSite(siteId);
  const query = diffParams(new URL(req.url).searchParams);
  return jsonNoStore(await getDiffPage(defaultBacklinksDeps(), site, query));
});
