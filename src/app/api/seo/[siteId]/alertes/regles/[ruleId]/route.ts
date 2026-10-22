import { apiHandler } from "@/lib/http";
import { deleteAlertRule, updateAlertRule } from "@/lib/seo/alerts/rules-admin";
import { readBoundedJson } from "@/lib/seo/audit/score-route";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const BODY_MAX_BYTES = 16 * 1024;

/** Modifie une règle (corps partiel). Réponse : `{ rule }`. 404 si la règle n'est pas celle du site. */
export const PATCH = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/alertes/regles/[ruleId]">) => {
  const { siteId, ruleId } = await ctx.params;
  const rule = await updateAlertRule(siteId, ruleId, await readBoundedJson(req, { maxBytes: BODY_MAX_BYTES }));
  return Response.json({ rule }, { headers: NO_STORE });
});

/** Supprime une règle ; les alertes déjà créées sont conservées. Réponse : `{ ok: true }`. */
export const DELETE = apiHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/alertes/regles/[ruleId]">) => {
  const { siteId, ruleId } = await ctx.params;
  await deleteAlertRule(siteId, ruleId);
  return Response.json({ ok: true }, { headers: NO_STORE });
});
