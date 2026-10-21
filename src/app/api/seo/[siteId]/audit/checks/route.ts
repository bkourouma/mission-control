import { apiHandler } from "@/lib/http";
import { listChecks } from "@/lib/seo/audit/checks-logic-settings";
import { jsonNoStore } from "@/lib/seo/audit/score-route";

export const dynamic = "force-dynamic";

/** Les contrôles du catalogue tels qu'ils s'appliquent à ce site (état, niveau effectif, seuils). */
export const GET = apiHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/audit/checks">) => {
  const { siteId } = await ctx.params;
  return jsonNoStore(await listChecks(siteId));
});
