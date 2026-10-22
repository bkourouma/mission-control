/**
 * Idées de mots-clés — `/api/seo/[siteId]/mots-cles/recherche/idees`.
 *
 * GET  : `?q=&lieu=&langue=&mode=&limite=&tri=&page=&taille=&groupes=1` plus le filtre (`volMin`, `volMax`, `kdMin`, `kdMax`,
 *        `cpcMin`, `cpcMax`, `motsMin`, `motsMax`, `intentions`, `inclure`, `exclure`, `elements`, `elementsMode` : mêmes noms que
 *        l'export). `mode` : broad (défaut), phrase, exact, related, suggestions, questions ; `limite` : 1 à IDEAS_MAX_LIMIT
 *        (demandée à Labs, incluse dans la cible du cache) ; `taille` : 50 par défaut, 200 au plus. `lieu` et `langue` absents
 *        reprennent le pays et la langue du site. Lit le cache et renvoie le DEVIS (`execute: false`) : JAMAIS d'appel facturé.
 *        Statut 200 quel que soit `status` : l'écran lit `status` et `message`.
 * POST : corps `{ query, locationCode, languageCode, mode?, limit?, filter?, sort?, page?, pageSize?, clusters?, refresh?,
 *        maxCostUsd? }` = CONFIRMATION du devis (`execute: true`) ; `filter` suit `KeywordFilter`, `sort` est « volume:desc ».
 *        Site archivé : 409 `site_archived`.
 * Réponse : `KeywordEnvelope<IdeasView>` (recherche-types.ts). Le moteur renvoie TOUTES les idées du mode ; ici on filtre, trie et
 * pagine côté serveur, et les groupes (`clusters`) sont calculés sur toutes les idées filtrées. `data` nul reste nul. POST : 402
 * `cap_reached` et 503 `not_configured` répondent `{ error, code, envelope }` ; 409 `cost_changed` si le devis dépasse
 * `maxCostUsd` ; 400 paramètre invalide ; 404 site inconnu.
 */
import { readBoundedJson } from "@/lib/seo/audit/score-route";
import { keywordRoute, loadKeywordSite } from "@/lib/seo/keywords-research/route-helpers";
import { getKeywordEngine } from "@/lib/seo/keywords-research/service-default";
import { ideasFromBody, ideasFromUrl } from "../recherche-params";
import { envelopeResponse, ideasEnvelope, siteDefaults } from "../recherche-reponse";

export const dynamic = "force-dynamic";

type Ctx = RouteContext<"/api/seo/[siteId]/mots-cles/recherche/idees">;

export const GET = keywordRoute(async (req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  const site = await loadKeywordSite(siteId);
  const p = ideasFromUrl(new URL(req.url).searchParams, siteDefaults(site));
  const envelope = await getKeywordEngine().ideas({ ...p.search, mode: p.mode, limit: p.limit, execute: false, refresh: false });
  return envelopeResponse(ideasEnvelope(envelope, p), "GET");
});

export const POST = keywordRoute(async (req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  await loadKeywordSite(siteId, { paid: true });
  const p = ideasFromBody(await readBoundedJson(req));
  const envelope = await getKeywordEngine().ideas({ ...p.search, mode: p.mode, limit: p.limit, execute: true, refresh: p.refresh, maxCostUsd: p.maxCostUsd });
  return envelopeResponse(ideasEnvelope(envelope, p), "POST");
});
