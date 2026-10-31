import { isWeekKey } from "@/components/seo/autopilote/etat-des-lieux/logic";
import { apiHandler, notFound } from "@/lib/http";
import { jsonNoStore } from "@/lib/seo/audit/score-route";
import { findReport, findSite } from "../../serialisation";

export const dynamic = "force-dynamic";

/**
 * Un état des lieux complet (chiffres relus, état du versement, Markdown du fichier). `weekKey` : « 2026-W44 ».
 * Réponse : `{ report: ReportDetailDto }`. Site inconnu, semaine mal formée ou sans rapport : 404.
 */
export const GET = apiHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/autopilote/rapports/[weekKey]">) => {
  const { siteId, weekKey } = await ctx.params;
  if (!(await findSite(siteId))) throw notFound("Site");
  if (!isWeekKey(weekKey)) throw notFound("Semaine");
  const report = await findReport(siteId, weekKey);
  if (!report) throw notFound("État des lieux de cette semaine");
  return jsonNoStore({ report });
});
