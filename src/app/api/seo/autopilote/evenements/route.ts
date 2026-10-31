import type { JournalListDto } from "@/components/seo/autopilote/journal/types";
import { apiHandler } from "@/lib/http";
import { monthlyEventCost } from "@/lib/seo/autopilote/journal";
import { analyserFiltres } from "./filtres";
import { lirePage, lireSites, toEventDto } from "./serialisation";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Journal des actions de l'autopilote SEO : liste filtrée, du plus récent au plus ancien, paginée par curseur.
 * Paramètres : site, type, gravite (listes séparées par des virgules, valeurs inconnues refusées en 400), du, au (AAAA-MM-JJ, inclus),
 * before (curseur `nextBefore`), limit (1 à 200, 50 par défaut).
 * Réponse : `JournalListDto` { items, total, nextBefore, monthCostUsd, sites }.
 */
export const GET = apiHandler(async (req: Request) => {
  const filtres = analyserFiltres(new URL(req.url).searchParams);
  const [page, sites, monthCostUsd] = await Promise.all([lirePage(filtres), lireSites(), monthlyEventCost(filtres.siteId ?? null, new Date())]);
  const body: JournalListDto = {
    items: page.rows.map((r) => toEventDto(r, sites.noms)),
    total: page.total,
    nextBefore: page.nextBefore,
    monthCostUsd,
    sites: sites.proposes,
  };
  return Response.json(body, { headers: NO_STORE });
});
