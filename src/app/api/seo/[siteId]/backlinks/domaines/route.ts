import { defaultBacklinksDeps } from "@/lib/seo/backlinks/deps";
import { getDomainsPage } from "@/lib/seo/backlinks/service";
import { jsonNoStore, keywordRoute, loadKeywordSite } from "@/lib/seo/keywords-research/route-helpers";
import { domainsParams } from "../params";

export const dynamic = "force-dynamic";

/** Domaines référents d'un relevé (`?releve=&q=&tri=rang|liens|premiere-vue|domaine|spam&surveiller=oui&ordre=&page=&taille=`). Lecture seule. */
export const GET = keywordRoute(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/backlinks/domaines">) => {
  const { siteId } = await ctx.params;
  const site = await loadKeywordSite(siteId);
  const { releve, ...query } = domainsParams(new URL(req.url).searchParams);
  return jsonNoStore(await getDomainsPage(defaultBacklinksDeps(), site, releve, query));
});
