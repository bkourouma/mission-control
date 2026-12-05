import { prisma } from "@/lib/db";
import { apiHandler, notFound } from "@/lib/http";
import { loadWeeklyForecast } from "@/lib/seo/forecast/service";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Prévision des clics hebdomadaires sur 12 semaines (lissage de Holt amorti, à partir de GscDay). Aucun appel payant.
 * Réponse : `{ state: "ok", history, forecast, weeksOfHistory, method, generatedAt }`, `{ state: "insufficient", weeksOfHistory }`
 * ou `{ state: "no-source" }`. Site inconnu = 404.
 */
export const GET = apiHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/prevision">) => {
  const { siteId } = await ctx.params;
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true } });
  if (!site) throw notFound("Site");
  return Response.json(await loadWeeklyForecast(siteId), { headers: NO_STORE });
});
