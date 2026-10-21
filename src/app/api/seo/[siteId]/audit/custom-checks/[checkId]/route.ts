import { apiHandler } from "@/lib/http";
import { requestReevaluation } from "@/lib/seo/audit/checks-logic-recalc";
import { deleteCustomCheck, getCustomCheck, updateCustomCheck } from "@/lib/seo/audit/custom-checks";
import { jsonNoStore, readBoundedJson } from "@/lib/seo/audit/score-route";

export const dynamic = "force-dynamic";

type Ctx = RouteContext<"/api/seo/[siteId]/audit/custom-checks/[checkId]">;

export const GET = apiHandler(async (_req: Request, ctx: Ctx) => {
  const { siteId, checkId } = await ctx.params;
  return jsonNoStore(await getCustomCheck(siteId, checkId));
});

/** Modifie un contrôle personnalisé (nom, niveau, rapport, filtre, activation) ; réévaluation en tâche de fond (202, ou 200 sans audit lisible). */
export const PATCH = apiHandler(async (req: Request, ctx: Ctx) => {
  const { siteId, checkId } = await ctx.params;
  const check = await updateCustomCheck(siteId, checkId, await readBoundedJson(req));
  const { recalculating } = await requestReevaluation(siteId);
  return jsonNoStore({ check, recalculating }, recalculating ? 202 : 200);
});

/** Supprime un contrôle personnalisé ; réévaluation en tâche de fond (202, ou 200 sans audit lisible). */
export const DELETE = apiHandler(async (_req: Request, ctx: Ctx) => {
  const { siteId, checkId } = await ctx.params;
  await deleteCustomCheck(siteId, checkId);
  const { recalculating } = await requestReevaluation(siteId);
  return jsonNoStore({ ok: true, recalculating }, recalculating ? 202 : 200);
});
