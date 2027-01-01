import { apiHandler } from "@/lib/http";
import { parseAlertListQuery } from "@/lib/seo/alerts/list-query";
import { listAlerts } from "@/lib/seo/alerts/queries";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Alertes du site, filtrées et paginées (paramètres : status, kind, severity, from, to, includeDisabled, page, limit :
 * voir list-query.ts). Exclut par défaut les types désactivés dans les réglages du site ; `includeDisabled=true` renvoie
 * tout l'historique. Réponse : `{ alerts, total, page, pageSize }`. Paramètre inconnu ou invalide = 400, site inconnu = 404.
 */
export const GET = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/alertes">) => {
  const { siteId } = await ctx.params;
  const query = parseAlertListQuery(new URL(req.url).searchParams);
  return Response.json(await listAlerts(siteId, query), { headers: NO_STORE });
});
