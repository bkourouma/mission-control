import { prisma } from "@/lib/db";
import { apiHandler, HttpError } from "@/lib/http";
import { getCollectionStatus } from "@/lib/seo/rank-collect";
import { estimateSitesMonthlyCost } from "@/lib/seo/rank-cost";
import { loadSpendSummary } from "@/lib/seo/spend-summary";

export const dynamic = "force-dynamic";

/**
 * État de la collecte des positions d'un site (identifiants DataForSEO présents ou non, plafond mensuel et dépense du mois,
 * relevés attendus / reçus / en cours cette semaine) et coût mensuel prévisionnel (mots-clés × appareils × 4,33 × 0,0066 $ + métriques).
 * `spend` est le résumé du compteur (dépense du mois, plafond, niveau d'alerte, ventilation par service sans les marqueurs `serp_pending`).
 * `estimate` porte sur l'ensemble des sites, car le plafond est global ; `estimate.perSite` donne la part de chaque site.
 */
export const GET = apiHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/mots-cles/collecte">) => {
  const { siteId } = await ctx.params;
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true } });
  if (!site) throw new HttpError(404, "Site introuvable.");
  // Une seule lecture de l'état et de l'estimation : le résumé du compteur les réutilise.
  const [status, estimate] = await Promise.all([getCollectionStatus({ siteId }), estimateSitesMonthlyCost()]);
  const spend = await loadSpendSummary({ siteId, includeBreakdown: true, status, estimate });
  return Response.json({ status, estimate, spend }, { headers: { "Cache-Control": "no-store" } });
});
