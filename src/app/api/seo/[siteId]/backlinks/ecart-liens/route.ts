import { readJson } from "@/lib/http";
import { defaultBacklinksDeps } from "@/lib/seo/backlinks/deps";
import { getLinkGap, runLinkGap } from "@/lib/seo/backlinks/link-gap-service";
import { jsonNoStore, keywordRoute, loadKeywordSite } from "@/lib/seo/keywords-research/route-helpers";
import { launchBody } from "../params";

export const dynamic = "force-dynamic";

type Ctx = RouteContext<"/api/seo/[siteId]/backlinks/ecart-liens">;

/**
 * Écart de liens avec les concurrents suivis (domaines qui lient au moins un concurrent mais pas le site), lu dans le
 * cache avec son devis. Ne lance JAMAIS d'appel facturé.
 */
export const GET = keywordRoute(async (_req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  const site = await loadKeywordSite(siteId);
  return jsonNoStore(await getLinkGap(defaultBacklinksDeps(), site));
});

/** Analyse les concurrents manquants au cache (corps `{ maxCostUsd, actualiser? }`) : un appel facturé par concurrent. */
export const POST = keywordRoute(async (req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  const site = await loadKeywordSite(siteId);
  const body = launchBody(await readJson(req));
  return jsonNoStore(await runLinkGap(defaultBacklinksDeps(), site, body));
});
