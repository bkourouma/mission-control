import { apiHandler } from "@/lib/http";
import { compareAudits } from "@/lib/seo/audit/compare";
import { jsonNoStore, textParam } from "@/lib/seo/audit/score-route";

export const dynamic = "force-dynamic";

/** Compare deux audits (`?vers=<audit récent>&depuis=<audit de référence>`) ; par défaut le dernier et le précédent. */
export const GET = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/audit/compare">) => {
  const { siteId } = await ctx.params;
  const sp = new URL(req.url).searchParams;
  return jsonNoStore(await compareAudits(siteId, { toAuditId: textParam(sp, "vers"), fromAuditId: textParam(sp, "depuis") }));
});
