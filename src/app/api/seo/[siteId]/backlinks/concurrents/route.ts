import { readJson } from "@/lib/http";
import { defaultBacklinksDeps } from "@/lib/seo/backlinks/deps";
import { getComparison, runComparison } from "@/lib/seo/backlinks/service";
import { jsonNoStore, keywordRoute, loadKeywordSite } from "@/lib/seo/keywords-research/route-helpers";
import { launchBody } from "../params";

export const dynamic = "force-dynamic";

type Ctx = RouteContext<"/api/seo/[siteId]/backlinks/concurrents">;

/** Comparaison d'autorité avec les concurrents suivis, lue dans le cache avec son devis. Ne lance JAMAIS d'appel facturé. */
export const GET = keywordRoute(async (_req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  const site = await loadKeywordSite(siteId);
  return jsonNoStore(await getComparison(defaultBacklinksDeps(), site));
});

/** Récupère le résumé des concurrents manquants au cache (corps `{ maxCostUsd, actualiser? }`). */
export const POST = keywordRoute(async (req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  const site = await loadKeywordSite(siteId);
  const body = launchBody(await readJson(req));
  return jsonNoStore(await runComparison(defaultBacklinksDeps(), site, body));
});
