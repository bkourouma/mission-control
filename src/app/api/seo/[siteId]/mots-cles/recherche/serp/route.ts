/**
 * Dix premiers résultats d'un mot-clé — `/api/seo/[siteId]/mots-cles/recherche/serp`.
 *
 * GET  : `?q=&lieu=&langue=&detail=urls|traffic|counts` (défaut `traffic`) ; `lieu` et `langue` absents reprennent le pays et
 *        la langue du site (400 si le pays n'a pas de code de lieu connu). Lit le cache et renvoie le DEVIS
 *        (`execute: false`) : JAMAIS d'appel facturé. Statut 200 quel que soit `status` (`ready`, `needs_call`,
 *        `cap_reached`, `not_configured`) : l'écran lit `status` et `message`.
 * POST : corps `{ query, locationCode, languageCode, detail?, refresh?, maxCostUsd? }` = CONFIRMATION du devis
 *        (`execute: true`). `refresh: true` force un nouvel appel. Site archivé : 409 `site_archived`.
 * Réponse : l'enveloppe `KeywordEnvelope<KeywordSerpOverview>` du moteur telle quelle. POST : 402 `cap_reached` et 503
 * `not_configured` répondent `{ error, code, envelope }` ; 409 `cost_changed` si le devis dépasse `maxCostUsd` ;
 * 400 paramètre invalide ; 404 site inconnu.
 */
import { readBoundedJson } from "@/lib/seo/audit/score-route";
import { keywordRoute, loadKeywordSite } from "@/lib/seo/keywords-research/route-helpers";
import { getKeywordEngine } from "@/lib/seo/keywords-research/service-default";
import { searchFromUrl, serpDetailFromUrl, serpRunFromBody } from "../recherche-params";
import { envelopeResponse, siteDefaults } from "../recherche-reponse";

export const dynamic = "force-dynamic";

type Ctx = RouteContext<"/api/seo/[siteId]/mots-cles/recherche/serp">;

export const GET = keywordRoute(async (req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  const site = await loadKeywordSite(siteId);
  const sp = new URL(req.url).searchParams;
  const search = searchFromUrl(sp, siteDefaults(site));
  const detail = serpDetailFromUrl(sp);
  return envelopeResponse(await getKeywordEngine().serp({ ...search, detail, execute: false, refresh: false }), "GET");
});

export const POST = keywordRoute(async (req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  await loadKeywordSite(siteId, { paid: true });
  const { search, detail, refresh, maxCostUsd } = serpRunFromBody(await readBoundedJson(req));
  return envelopeResponse(await getKeywordEngine().serp({ ...search, detail, execute: true, refresh, maxCostUsd }), "POST");
});
