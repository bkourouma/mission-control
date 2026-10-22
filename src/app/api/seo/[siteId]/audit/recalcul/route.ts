import { apiHandler } from "@/lib/http";
import { readRecalculating } from "@/lib/seo/audit/recalc-state";
import { jsonNoStore, textParam } from "@/lib/seo/audit/score-route";

export const dynamic = "force-dynamic";

/** Recalcul en cours ? (`?audit=` facultatif, sinon le dernier audit lisible) : `{ recalculating }`, une seule lecture légère. */
export const GET = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/audit/recalcul">) => {
  const { siteId } = await ctx.params;
  const sp = new URL(req.url).searchParams;
  return jsonNoStore({ recalculating: await readRecalculating(siteId, textParam(sp, "audit")) });
});
