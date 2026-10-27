import type { RecommendationListDto } from "@/components/seo/superviseur/types";
import { countByStatus, listRecommendations } from "@/lib/seo/superviseur/store";
import { recommandationHandler } from "./erreurs";
import { analyserFiltres } from "./filtres";
import { listSiteRefs, toRecommendationDto } from "./serialisation";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Boîte de réception du superviseur SEO : liste filtrée et paginée.
 * Paramètres : site, status, priority, kind, source (listes séparées par des virgules, répétables), q, sort, limit, offset.
 * Réponse : `RecommendationListDto`. `counts` ne dépend que des sites demandés, pas des autres filtres.
 */
export const GET = recommandationHandler(async (req: Request) => {
  const { filter, siteIds, limit, offset } = analyserFiltres(new URL(req.url).searchParams);
  const [{ items, total }, counts, sites] = await Promise.all([listRecommendations(filter), countByStatus(siteIds), listSiteRefs()]);
  const parId = new Map(sites.map((s) => [s.id, s]));
  const body: RecommendationListDto = { items: items.map((r) => toRecommendationDto(r, parId)), total, limit, offset, counts, sites };
  return Response.json(body, { headers: NO_STORE });
});
