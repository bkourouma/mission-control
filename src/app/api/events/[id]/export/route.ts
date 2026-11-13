import type { NextRequest } from "next/server";
import { exportEventCsv } from "@/lib/crm/events";
import { apiHandler } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Liste des invités au format tableur (feuille d'émargement, accueil de l'hôtel). */
export const GET = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/events/[id]/export">) => {
  const { id } = await ctx.params;
  const { filename, csv } = await exportEventCsv(id);
  return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${filename}"`, "Cache-Control": "no-store" } });
});
