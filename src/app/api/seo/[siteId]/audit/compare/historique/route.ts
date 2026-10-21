import { apiHandler } from "@/lib/http";
import { listAuditHistory } from "@/lib/seo/audit/compare";
import { intParam, jsonNoStore } from "@/lib/seo/audit/score-route";

export const dynamic = "force-dynamic";

/** Historique des audits terminés (`?limite=10`, de 1 à 200). */
export const GET = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/audit/compare/historique">) => {
  const { siteId } = await ctx.params;
  return jsonNoStore(await listAuditHistory(siteId, intParam(new URL(req.url).searchParams, "limite", { min: 1, max: 200 })));
});
