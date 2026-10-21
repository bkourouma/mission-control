import { apiHandler } from "@/lib/http";
import { getTopIssues } from "@/lib/seo/audit/score-issues";
import { intParam, jsonNoStore, textParam } from "@/lib/seo/audit/score-route";

export const dynamic = "force-dynamic";

/** Principaux problèmes (`?audit=&limite=10`, de 1 à 50). */
export const GET = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/audit/issues/top">) => {
  const { siteId } = await ctx.params;
  const sp = new URL(req.url).searchParams;
  return jsonNoStore(await getTopIssues(siteId, { auditId: textParam(sp, "audit"), limit: intParam(sp, "limite", { min: 1, max: 50 }) }));
});
