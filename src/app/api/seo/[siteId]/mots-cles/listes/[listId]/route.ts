/**
 * Une liste de mots-clés du site.
 *  - GET    : la liste et ses éléments, filtrés, triés et paginés → `{ list, items, total, filtered, page, pageSize, pageCount }`.
 *             Paramètres : filtres de la recherche (volMin, kdMax, inclure…), `tri` (« volume:desc »), `page`, `taille`.
 *  - PATCH  : renomme ou change les étiquettes (corps `{ name?, tags? }`) → `{ list }`.
 *  - DELETE : supprime la liste et ses éléments → `{ deleted: true }`.
 * Une liste d'un autre site est introuvable (404).
 */
import { HttpError } from "@/lib/http";
import { readBoundedJson } from "@/lib/seo/audit/score-route";
import { FilterInputError, filterFromSearchParams, filterSortPaginate, listItemToRow, parseSort, type SortSpec } from "@/lib/seo/keywords-research/filters";
import { deleteKeywordList, getKeywordList, updateKeywordList } from "@/lib/seo/keywords-research/lists";
import { jsonNoStore, keywordRoute, loadKeywordSite } from "@/lib/seo/keywords-research/route-helpers";
import { updateKeywordListSchema } from "@/lib/seo/keywords-research/types";

export const dynamic = "force-dynamic";

/** Entier positif lu dans l'URL ; absent → undefined ; illisible → 400. */
function intParam(sp: URLSearchParams, name: string): number | undefined {
  const text = sp.get(name)?.trim();
  if (!text) return undefined;
  if (!/^\d{1,6}$/.test(text)) throw new HttpError(400, `Le paramètre « ${name} » doit être un entier positif.`);
  return Number(text);
}

export const GET = keywordRoute(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/mots-cles/listes/[listId]">) => {
  const { siteId, listId } = await ctx.params;
  const site = await loadKeywordSite(siteId);
  const sp = new URL(req.url).searchParams;

  let sort: SortSpec;
  try {
    sort = parseSort(sp.get("tri"));
  } catch (err) {
    if (err instanceof FilterInputError) throw new HttpError(400, err.message);
    throw err;
  }
  const filter = filterFromSearchParams(sp);
  if (!filter.ok) throw new HttpError(400, filter.error);
  const page = intParam(sp, "page");
  const pageSize = intParam(sp, "taille");

  const { list, items } = await getKeywordList(site.id, listId);
  const byId = new Map(items.map((item) => [item.id, item]));
  const rows = items.map((item) => ({ ...listItemToRow(item), id: item.id }));
  const result = filterSortPaginate(rows, { filter: filter.filter, sort, page, pageSize });
  const ordered = result.rows.flatMap((row) => {
    const item = byId.get(row.id);
    return item ? [item] : [];
  });
  return jsonNoStore({ list, items: ordered, total: result.total, filtered: result.filtered, page: result.page, pageSize: result.pageSize, pageCount: result.pageCount });
});

export const PATCH = keywordRoute(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/mots-cles/listes/[listId]">) => {
  const { siteId, listId } = await ctx.params;
  const site = await loadKeywordSite(siteId, { write: true });
  const input = updateKeywordListSchema.parse(await readBoundedJson(req));
  return jsonNoStore({ list: await updateKeywordList(site.id, listId, input) });
});

export const DELETE = keywordRoute(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/mots-cles/listes/[listId]">) => {
  const { siteId, listId } = await ctx.params;
  const site = await loadKeywordSite(siteId, { write: true });
  await deleteKeywordList(site.id, listId);
  return jsonNoStore({ deleted: true });
});
