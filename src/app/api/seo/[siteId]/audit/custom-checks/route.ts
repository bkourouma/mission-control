import { apiHandler } from "@/lib/http";
import { requestReevaluation } from "@/lib/seo/audit/checks-logic-recalc";
import { createCustomCheck, listCustomChecks } from "@/lib/seo/audit/custom-checks";
import { assertSite, jsonNoStore, readBoundedJson } from "@/lib/seo/audit/score-route";

export const dynamic = "force-dynamic";

/** Les contrôles personnalisés du site. */
export const GET = apiHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/audit/custom-checks">) => {
  const { siteId } = await ctx.params;
  await assertSite(siteId);
  return jsonNoStore(await listCustomChecks(siteId));
});

/**
 * Crée un contrôle personnalisé (`{ name, severity, report?, filter, enabled? }`). Le contrôle est enregistré, puis la
 * réévaluation du dernier audit part en tâche de fond : 202 `{ check, recalculating: true }` (201 sans audit lisible).
 */
export const POST = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/audit/custom-checks">) => {
  const { siteId } = await ctx.params;
  const check = await createCustomCheck(siteId, await readBoundedJson(req));
  const { recalculating } = await requestReevaluation(siteId);
  return jsonNoStore({ check, recalculating }, recalculating ? 202 : 201);
});
