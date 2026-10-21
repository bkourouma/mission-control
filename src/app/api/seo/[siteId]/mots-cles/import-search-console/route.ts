import type { NextRequest } from "next/server";
import { apiHandler } from "@/lib/http";
import { gscImportSchema, importFromSearchConsole } from "@/lib/seo/site-keywords";

export const dynamic = "force-dynamic";

/** Importe les requêtes les plus vues de Search Console (`{ days?, limit?, minImpressions?, tags? }`, corps facultatif). */
export const POST = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/mots-cles/import-search-console">) => {
  const { siteId } = await ctx.params;
  const text = await req.text();
  let raw: unknown = {};
  if (text.trim()) {
    try {
      raw = JSON.parse(text);
    } catch {
      return Response.json({ error: "Corps de requête JSON invalide." }, { status: 400 });
    }
  }
  const body = gscImportSchema.parse(raw);
  return Response.json(await importFromSearchConsole(siteId, body), { status: 201 });
});
