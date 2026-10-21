import { apiHandler, HttpError } from "@/lib/http";
import { getSpeedSummary } from "@/lib/seo/speed/read";

export const dynamic = "force-dynamic";

/** Synthèse de vitesse d'un site (dernières mesures PageSpeed, répartition, état de la clé) : aucune clé n'est renvoyée. */
export const GET = apiHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/audit/speed">) => {
  const { siteId } = await ctx.params;
  const summary = await getSpeedSummary(siteId);
  if (!summary) throw new HttpError(404, "Site introuvable.");
  return Response.json(summary, { headers: { "Cache-Control": "no-store" } });
});
