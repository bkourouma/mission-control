import { apiHandler } from "@/lib/http";
import { listComparedPages } from "@/lib/seo/audit/compare";
import { intParam, jsonNoStore, requiredEnumParam, textParam } from "@/lib/seo/audit/score-route";

export const dynamic = "force-dynamic";

/** Adresses ajoutées ou disparues entre deux audits (`?type=ajoutees|disparues&vers=&depuis=&page=&taille=`). */
export const GET = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/audit/compare/pages">) => {
  const { siteId } = await ctx.params;
  const sp = new URL(req.url).searchParams;
  const type = requiredEnumParam(sp, "type", ["ajoutees", "disparues"] as const);
  return jsonNoStore(
    await listComparedPages(siteId, {
      kind: type === "ajoutees" ? "added" : "removed",
      toAuditId: textParam(sp, "vers"),
      fromAuditId: textParam(sp, "depuis"),
      page: intParam(sp, "page", { min: 1 }),
      pageSize: intParam(sp, "taille", { min: 1, max: 200 }),
    }),
  );
});
