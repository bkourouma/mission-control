import type { RecommendationListDto } from "@/components/seo/superviseur/types";
import { evaluateRecommendationPublicationGate } from "@/lib/seo/publication/recommendation-gate";
import { countByStatus, listRecommendations } from "@/lib/seo/superviseur/store";
import { recommandationHandler } from "./erreurs";
import { analyserFiltres } from "./filtres";
import { listSiteRefs, toRecommendationDto, withPublicationGate } from "./serialisation";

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
  const dtos = await Promise.all(
    items.map(async (r) => {
      const base = toRecommendationDto(r, parId);
      if (r.kind !== "CODE" || r.status !== "READY_TO_MERGE" || !r.pageUrl?.trim()) return base;
      const gate = await evaluateRecommendationPublicationGate(r).catch(() => null);
      return withPublicationGate(base, gate);
    }),
  );
  const body: RecommendationListDto = { items: dtos, total, limit, offset, counts, sites };
  return Response.json(body, { headers: NO_STORE });
});
