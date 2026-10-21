import { apiHandler } from "@/lib/http";
import { listIssuePages } from "@/lib/seo/audit/score-issues";
import { intParam, jsonNoStore, requiredParam, textParam } from "@/lib/seo/audit/score-route";

export const dynamic = "force-dynamic";

/** Pages concernées par un problème (`?audit=&controle=<checkId>&page=&taille=`, 200 au plus par page). */
export const GET = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/audit/issues/pages">) => {
  const { siteId } = await ctx.params;
  const sp = new URL(req.url).searchParams;
  return jsonNoStore(
    await listIssuePages(siteId, {
      auditId: textParam(sp, "audit"),
      checkId: requiredParam(sp, "controle"),
      page: intParam(sp, "page", { min: 1 }),
      pageSize: intParam(sp, "taille", { min: 1, max: 200 }),
    }),
  );
});
