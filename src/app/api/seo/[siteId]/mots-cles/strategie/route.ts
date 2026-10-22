import { readBoundedJson } from "@/lib/seo/audit/score-route";
import { jsonNoStore, keywordRoute, loadKeywordSite } from "@/lib/seo/keywords-research/route-helpers";
import { getKeywordEngine } from "@/lib/seo/keywords-research/service-default";
import { listStrategies, quoteStrategy, resumeStrategy, startStrategy } from "@/lib/seo/keywords-research/strategy-run";
import { parseStrategyBody, parseStrategyLimit } from "./strategie-params";

export const dynamic = "force-dynamic";

/**
 * Stratégies de contenu du site, récentes d'abord : `{ strategies: ContentStrategyDto[] }`.
 * `?limite=` : entier de 1 à 50 (20 par défaut) ; autre valeur : 400. Lecture seule : aucun appel payant.
 * Refus : 404 site inconnu, 400 limite invalide.
 */
export const GET = keywordRoute(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/mots-cles/strategie">) => {
  const { siteId } = await ctx.params;
  const site = await loadKeywordSite(siteId);
  const limit = parseStrategyLimit(new URL(req.url).searchParams.get("limite"));
  return jsonNoStore({ strategies: await listStrategies(site.id, { limit }) });
});

/**
 * Devis, lancement ou reprise d'une stratégie. Corps JSON, champ `action` obligatoire :
 *  - `{ action: "quote", seeds, locationCode, languageCode }` : 200 `StrategyQuote` (devis avant lancement, rien n'est facturé ;
 *    accepté même pour un site archivé) ;
 *  - `{ action: "start", seeds, locationCode, languageCode, maxCostUsd? }` : 202 `{ strategy }`, la stratégie tourne en tâche
 *    de fond (suivre `GET strategie/[strategyId]`) ;
 *  - `{ action: "resume", strategyId, maxCostUsd? }` : 202 `{ strategy }`, reprise d'une stratégie échouée ou orpheline, sans
 *    repayer ce qui l'est déjà (uniquement sur appel explicite).
 * Refus : 400 corps invalide, trop gros, action inconnue, 0 ou plus de 5 graines, doublon ; 402 `cap_reached` (plafond mensuel) ;
 * 404 site ou stratégie inconnus (une stratégie d'un autre site est inconnue) ; 409 `site_archived`, `strategy_running`,
 * `cost_changed` (devis supérieur à `maxCostUsd`), `strategy_done` (reprise d'une stratégie terminée) ; 503 `not_configured`.
 */
export const POST = keywordRoute(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/mots-cles/strategie">) => {
  const { siteId } = await ctx.params;
  // Le site est vérifié d'abord (404), puis le corps. L'archivage ne bloque que les actions payantes (start, resume), refusées par la logique métier (409).
  const site = await loadKeywordSite(siteId);
  const body = parseStrategyBody(await readBoundedJson(req));
  const deps = { engine: getKeywordEngine() };

  if (body.action === "quote") {
    const { seeds, locationCode, languageCode } = body;
    return jsonNoStore(await quoteStrategy(deps.engine, { seeds, locationCode, languageCode }));
  }
  if (body.action === "start") {
    const { seeds, locationCode, languageCode, maxCostUsd } = body;
    return jsonNoStore({ strategy: await startStrategy(deps, site.id, { seeds, locationCode, languageCode }, { maxCostUsd }) }, 202);
  }
  return jsonNoStore({ strategy: await resumeStrategy(deps, site.id, body.strategyId, { maxCostUsd: body.maxCostUsd }) }, 202);
});
