import { apiHandler } from "@/lib/http";
import { getIssueCountsByReport } from "@/lib/seo/audit/score-issues";
import { jsonNoStore, textParam } from "@/lib/seo/audit/score-route";

export const dynamic = "force-dynamic";

/** Compteurs par rapport thématique et par niveau (`?audit=`). */
export const GET = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/audit/issues/rapports">) => {
  const { siteId } = await ctx.params;
  const sp = new URL(req.url).searchParams;
  return jsonNoStore(await getIssueCountsByReport(siteId, { auditId: textParam(sp, "audit") }));
});
