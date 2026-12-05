import { CSV_BOM } from "@/components/seo/ui/data-table-logic";
import { apiHandler, notFound } from "@/lib/http";
import { NO_STORE, jsonNoStore } from "@/lib/seo/audit/score-route";
import { inventoryCsv, inventoryCsvFilename } from "@/lib/seo/content-inventory/csv";
import { paginateInventory, parseInventoryQuery, selectInventoryRows } from "@/lib/seo/content-inventory/list";
import { INVENTORY_READ_LIMIT, loadInventory } from "@/lib/seo/content-inventory/queries";

export const dynamic = "force-dynamic";

type Ctx = RouteContext<"/api/seo/[siteId]/contenus">;

/**
 * Inventaire de contenu : `?statut=&q=&tri=champ:asc|desc&page=&taille=`.
 * JSON `{ sources, audit, windows, total, page, pageCount, pageSize, counts, rows }` ; avec `format=csv`, toutes les lignes
 * filtrées et triées (20 000 au plus) en CSV.
 */
// `RouteContext` est un type global généré par Next (`next typegen`) : il types `ctx.params`.
export const GET = apiHandler(async (req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  const sp = new URL(req.url).searchParams;
  const query = parseInventoryQuery(sp);
  const data = await loadInventory(siteId);
  if (!data) throw notFound("Site");

  const selection = selectInventoryRows(data.rows, query); // un seul filtrage/tri par requête

  if (sp.get("format")?.trim().toLowerCase() === "csv") {
    const body = CSV_BOM + inventoryCsv(selection.rows.slice(0, INVENTORY_READ_LIMIT));
    return new Response(body, {
      status: 200,
      headers: {
        ...NO_STORE,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${inventoryCsvFilename(data.site.domain)}"`,
      },
    });
  }

  const res = paginateInventory(selection, query);
  return jsonNoStore({
    sources: data.sources,
    audit: data.audit,
    windows: data.windows,
    total: res.total,
    page: res.page,
    pageCount: res.pageCount,
    pageSize: query.pageSize,
    counts: res.counts,
    rows: res.rows,
  });
});
