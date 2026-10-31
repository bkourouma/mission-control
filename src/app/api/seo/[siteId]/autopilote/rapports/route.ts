import { apiHandler, notFound } from "@/lib/http";
import { intParam, jsonNoStore } from "@/lib/seo/audit/score-route";
import { findSite, HISTORY_DEFAULT_LIMIT, HISTORY_MAX_LIMIT, listReports } from "../serialisation";

export const dynamic = "force-dynamic";

/**
 * Historique des états des lieux du site, du plus récent au plus ancien, SANS le Markdown ni les chiffres.
 * Paramètre : limit (1 à 200, 52 par défaut). Réponse : `{ reports: ReportListItemDto[] }`. Site inconnu : 404.
 */
export const GET = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/autopilote/rapports">) => {
  const { siteId } = await ctx.params;
  if (!(await findSite(siteId))) throw notFound("Site");
  const limit = intParam(new URL(req.url).searchParams, "limit", { min: 1, max: HISTORY_MAX_LIMIT }) ?? HISTORY_DEFAULT_LIMIT;
  return jsonNoStore({ reports: await listReports(siteId, limit) });
});
