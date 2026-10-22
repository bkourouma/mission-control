/**
 * Éléments d'une liste de mots-clés.
 *  - POST   : ajoute des mots-clés (corps `{ items }`, 1 à 500) → 201 `{ added, alreadyPresent, items }` ; 409 si la liste est pleine.
 *  - DELETE : retire plusieurs éléments (corps `{ itemIds }`, 1 à 500 identifiants) → `{ removed }`.
 * Une liste d'un autre site est introuvable (404).
 */
import { z } from "zod";
import { readBoundedJson } from "@/lib/seo/audit/score-route";
import { addListItems, removeListItems } from "@/lib/seo/keywords-research/lists";
import { jsonNoStore, keywordRoute, loadKeywordSite } from "@/lib/seo/keywords-research/route-helpers";
import { MAX_ITEMS_PER_REQUEST, addListItemsSchema } from "@/lib/seo/keywords-research/types";

export const dynamic = "force-dynamic";

const removeItemsSchema = z.object({
  itemIds: z
    .array(z.string({ error: "Un identifiant de mot-clé est invalide." }).min(1, "Un identifiant de mot-clé est invalide.").max(64, "Un identifiant de mot-clé est invalide."), {
      error: "La liste des mots-clés à retirer est invalide.",
    })
    .min(1, "Indiquez au moins un mot-clé à retirer.")
    .max(MAX_ITEMS_PER_REQUEST, `Au plus ${MAX_ITEMS_PER_REQUEST} mots-clés peuvent être retirés à la fois.`),
});

export const POST = keywordRoute(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/mots-cles/listes/[listId]/elements">) => {
  const { siteId, listId } = await ctx.params;
  const site = await loadKeywordSite(siteId, { write: true });
  const { items } = addListItemsSchema.parse(await readBoundedJson(req));
  return jsonNoStore(await addListItems(site.id, listId, items), 201);
});

export const DELETE = keywordRoute(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/mots-cles/listes/[listId]/elements">) => {
  const { siteId, listId } = await ctx.params;
  const site = await loadKeywordSite(siteId, { write: true });
  const { itemIds } = removeItemsSchema.parse(await readBoundedJson(req));
  return jsonNoStore({ removed: await removeListItems(site.id, listId, itemIds) });
});
