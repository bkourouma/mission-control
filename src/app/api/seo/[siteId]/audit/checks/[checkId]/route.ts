import { apiHandler } from "@/lib/http";
import { requestReevaluation } from "@/lib/seo/audit/checks-logic-recalc";
import { patchCheck } from "@/lib/seo/audit/checks-logic-settings";
import { jsonNoStore, readBoundedJson } from "@/lib/seo/audit/score-route";

export const dynamic = "force-dynamic";

/**
 * Active, désactive ou change le niveau d'un contrôle (`{ enabled?, severity? }`). Le réglage est enregistré, puis la
 * réévaluation du dernier audit part en tâche de fond : 202 `{ check, recalculating: true }` (200 sans audit lisible).
 */
export const PATCH = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/audit/checks/[checkId]">) => {
  const { siteId, checkId } = await ctx.params;
  const check = await patchCheck(siteId, checkId, await readBoundedJson(req));
  const { recalculating } = await requestReevaluation(siteId);
  return jsonNoStore({ check, recalculating }, recalculating ? 202 : 200);
});
