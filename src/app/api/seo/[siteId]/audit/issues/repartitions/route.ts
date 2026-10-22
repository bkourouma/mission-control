import { apiHandler } from "@/lib/http";
import { loadResponseTimeDistribution, loadSchemaTypeDistribution } from "@/lib/seo/audit/score-issues";
import { jsonNoStore, resolveReadableAudit, textParam } from "@/lib/seo/audit/score-route";

export const dynamic = "force-dynamic";

/** Répartitions de l'audit lisible : temps de réponse et types de données structurées (`?audit=`). */
export const GET = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/audit/issues/repartitions">) => {
  const { siteId } = await ctx.params;
  const audit = await resolveReadableAudit(siteId, textParam(new URL(req.url).searchParams, "audit"));
  if (!audit) return jsonNoStore({ audit: null, tempsReponse: [], donneesStructurees: [] });
  const [tempsReponse, donneesStructurees] = await Promise.all([loadResponseTimeDistribution(audit.id), loadSchemaTypeDistribution(audit.id)]);
  return jsonNoStore({ audit: audit.id, tempsReponse, donneesStructurees });
});
