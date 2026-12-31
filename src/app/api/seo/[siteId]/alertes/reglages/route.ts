import { apiHandler } from "@/lib/http";
import { getSiteAlertSettings, updateSiteAlertSettings } from "@/lib/seo/alerts/site-settings";
import { readBoundedJson } from "@/lib/seo/audit/score-route";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const BODY_MAX_BYTES = 16 * 1024;

/** Réglages des alertes du site (valeurs par défaut sans ligne). Réponse : `{ settings }`. */
export const GET = apiHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/alertes/reglages">) => {
  const { siteId } = await ctx.params;
  return Response.json({ settings: await getSiteAlertSettings(siteId) }, { headers: NO_STORE });
});

/**
 * Enregistre les réglages. Le corps peut être PARTIEL : seuls les champs fournis sont modifiés (fusion avec l'existant), au
 * moins un champ est exigé. Lorsqu'un ou plusieurs types d'alertes sont désactivés, leurs alertes OPEN/SEEN sont résolues
 * immédiatement en base dans la même transaction. Réponse : `{ settings }` complets. Valeur hors bornes = 400.
 */
export const PUT = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/alertes/reglages">) => {
  const { siteId } = await ctx.params;
  const settings = await updateSiteAlertSettings(siteId, await readBoundedJson(req, { maxBytes: BODY_MAX_BYTES }));
  return Response.json({ settings }, { headers: NO_STORE });
});
