/**
 * Listes de mots-clés d'un site.
 *  - GET  : résumés des listes du site → `{ lists }`.
 *  - POST : crée une liste (corps `{ name, tags? }`) → 201 `{ list }` ; 409 si le nom est déjà pris ou si la limite est atteinte.
 * Toute lecture et écriture est limitée au site de l'URL (un site archivé refuse les écritures).
 */
import { readBoundedJson } from "@/lib/seo/audit/score-route";
import { createKeywordList, listKeywordLists } from "@/lib/seo/keywords-research/lists";
import { jsonNoStore, keywordRoute, loadKeywordSite } from "@/lib/seo/keywords-research/route-helpers";
import { createKeywordListSchema } from "@/lib/seo/keywords-research/types";

export const dynamic = "force-dynamic";

export const GET = keywordRoute(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/mots-cles/listes">) => {
  const { siteId } = await ctx.params;
  const site = await loadKeywordSite(siteId);
  return jsonNoStore({ lists: await listKeywordLists(site.id) });
});

export const POST = keywordRoute(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/mots-cles/listes">) => {
  const { siteId } = await ctx.params;
  const site = await loadKeywordSite(siteId, { write: true });
  const input = createKeywordListSchema.parse(await readBoundedJson(req));
  return jsonNoStore({ list: await createKeywordList(site.id, input) }, 201);
});
