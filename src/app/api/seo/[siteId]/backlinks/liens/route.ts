import { defaultBacklinksDeps } from "@/lib/seo/backlinks/deps";
import { getLinksPage } from "@/lib/seo/backlinks/service";
import { jsonNoStore, keywordRoute, loadKeywordSite } from "@/lib/seo/keywords-research/route-helpers";
import { linksParams } from "../params";

export const dynamic = "force-dynamic";

/** Liens entrants d'un relevé (`?releve=&q=&dofollow=oui|non|tous&tri=rang|source|premiere-vue|spam&surveiller=oui&ordre=&page=&taille=`). Lecture seule. */
export const GET = keywordRoute(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/backlinks/liens">) => {
  const { siteId } = await ctx.params;
  const site = await loadKeywordSite(siteId);
  const { releve, ...query } = linksParams(new URL(req.url).searchParams);
  return jsonNoStore(await getLinksPage(defaultBacklinksDeps(), site, releve, query));
});
