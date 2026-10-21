import { apiHandler, notFound } from "@/lib/http";
import { getCheck } from "@/lib/seo/audit/checks-catalog";
import { listComparedIssuePages } from "@/lib/seo/audit/compare";
import { intParam, jsonNoStore, requiredEnumParam, requiredParam, textParam } from "@/lib/seo/audit/score-route";

export const dynamic = "force-dynamic";

/** Pages concernées par un contrôle, nouvelles ou corrigées entre deux audits (`?controle=&type=nouveaux|corriges&vers=&depuis=&page=&taille=`). */
export const GET = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/audit/compare/problemes">) => {
  const { siteId } = await ctx.params;
  const sp = new URL(req.url).searchParams;
  const checkId = requiredParam(sp, "controle");
  const type = requiredEnumParam(sp, "type", ["nouveaux", "corriges"] as const);
  if (!getCheck(checkId) && !checkId.startsWith("custom:")) throw notFound("Contrôle");
  return jsonNoStore(
    await listComparedIssuePages(siteId, {
      checkId,
      kind: type === "nouveaux" ? "new" : "fixed",
      toAuditId: textParam(sp, "vers"),
      fromAuditId: textParam(sp, "depuis"),
      page: intParam(sp, "page", { min: 1 }),
      pageSize: intParam(sp, "taille", { min: 1, max: 200 }),
    }),
  );
});
