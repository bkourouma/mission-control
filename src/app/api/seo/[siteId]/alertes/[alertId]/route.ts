import { apiHandler } from "@/lib/http";
import { setAlertStatus } from "@/lib/seo/alerts/queries";
import { alertStatusUpdateSchema } from "@/lib/seo/alerts/types";
import { readBoundedJson } from "@/lib/seo/audit/score-route";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const BODY_MAX_BYTES = 16 * 1024;

/** Change le statut d'une alerte à la main (corps `{ status }`). Réponse : `{ alert }`. 404 si l'alerte n'est pas celle du site. */
export const PATCH = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/alertes/[alertId]">) => {
  const { siteId, alertId } = await ctx.params;
  const { status } = alertStatusUpdateSchema.parse(await readBoundedJson(req, { maxBytes: BODY_MAX_BYTES }));
  const alert = await setAlertStatus(siteId, alertId, status);
  return Response.json({ alert }, { headers: NO_STORE });
});
