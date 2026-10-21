import { prisma } from "@/lib/db";
import { apiHandler, HttpError } from "@/lib/http";
import { getCollectionStatus } from "@/lib/seo/rank-collect";
import { estimateSitesMonthlyCost } from "@/lib/seo/rank-cost";

export const dynamic = "force-dynamic";

/**
 * État de la collecte des positions d'un site (identifiants DataForSEO présents ou non, plafond mensuel et dépense du mois,
 * relevés attendus / reçus / en cours cette semaine) et coût mensuel prévisionnel (mots-clés × appareils × 4,33 × 0,006 $ + métriques).
 * `estimate` porte sur l'ensemble des sites, car le plafond est global ; `estimate.perSite` donne la part de chaque site.
 */
export const GET = apiHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/mots-cles/collecte">) => {
  const { siteId } = await ctx.params;
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true } });
  if (!site) throw new HttpError(404, "Site introuvable.");
  const [status, estimate] = await Promise.all([getCollectionStatus({ siteId }), estimateSitesMonthlyCost()]);
  return Response.json({ status, estimate }, { headers: { "Cache-Control": "no-store" } });
});
