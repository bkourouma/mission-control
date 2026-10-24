import { readJson } from "@/lib/http";
import { defaultBacklinksDeps } from "@/lib/seo/backlinks/deps";
import { runSurveyForSite } from "@/lib/seo/backlinks/service";
import { jsonNoStore, keywordRoute, loadKeywordSite } from "@/lib/seo/keywords-research/route-helpers";
import { launchBody } from "../params";

export const dynamic = "force-dynamic";

/**
 * Lance un relevé (corps `{ maxCostUsd, actualiser? }`) : seul appel facturé du module avec la comparaison.
 * Refus : 409 `site_archived` / `cost_changed`, 402 `cap_reached`, 503 `not_configured`, 403 `subscription_missing`, 502.
 */
export const POST = keywordRoute(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/backlinks/releve">) => {
  const { siteId } = await ctx.params;
  const site = await loadKeywordSite(siteId);
  const body = launchBody(await readJson(req));
  return jsonNoStore(await runSurveyForSite(defaultBacklinksDeps(), site, body));
});
