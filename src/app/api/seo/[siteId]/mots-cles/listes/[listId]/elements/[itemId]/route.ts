/**
 * Un élément d'une liste de mots-clés.
 *  - PATCH  : étiquettes et/ou note (corps `{ tags?, note? }`) → `{ item }`.
 *  - DELETE : retire l'élément → `{ removed: 1 }` ; 404 s'il n'existe pas.
 * Une liste d'un autre site est introuvable (404).
 */
import { readBoundedJson } from "@/lib/seo/audit/score-route";
import { removeListItem, updateListItem } from "@/lib/seo/keywords-research/lists";
import { jsonNoStore, keywordRoute, loadKeywordSite } from "@/lib/seo/keywords-research/route-helpers";
import { updateListItemSchema } from "@/lib/seo/keywords-research/types";

export const dynamic = "force-dynamic";

export const PATCH = keywordRoute(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/mots-cles/listes/[listId]/elements/[itemId]">) => {
  const { siteId, listId, itemId } = await ctx.params;
  const site = await loadKeywordSite(siteId, { write: true });
  const input = updateListItemSchema.parse(await readBoundedJson(req));
  return jsonNoStore({ item: await updateListItem(site.id, listId, itemId, input) });
});

export const DELETE = keywordRoute(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/mots-cles/listes/[listId]/elements/[itemId]">) => {
  const { siteId, listId, itemId } = await ctx.params;
  const site = await loadKeywordSite(siteId, { write: true });
  await removeListItem(site.id, listId, itemId);
  return jsonNoStore({ removed: 1 });
});
