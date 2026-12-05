import type { NextRequest } from "next/server";
import { apiHandler, readJson } from "@/lib/http";
import { estimateAddCost, loadAddCostBudget } from "@/lib/seo/rank-cost";
import { importKeywords, keywordImportSchema } from "@/lib/seo/site-keywords";

export const dynamic = "force-dynamic";

/**
 * Importe un fichier CSV ou TXT de mots-clés (`{ content, filename?, tags?, city?, dryRun? }` ; `city` : ville commune à tous
 * les mots-clés du fichier). `dryRun` : devis affiché avant l'import (rapport tel qu'il serait, coût du premier relevé et coût
 * mensuel des nouveaux mots-clés suivis, budget du mois) ; rien n'est écrit ni facturé.
 */
export const POST = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/mots-cles/import">) => {
  const { siteId } = await ctx.params;
  const body = keywordImportSchema.parse(await readJson(req));
  const options = { tags: body.tags, city: body.city };
  if (body.dryRun) {
    const report = await importKeywords(siteId, body.content, body.filename, { ...options, dryRun: true });
    const cost = estimateAddCost(report.added + report.reactivated, await loadAddCostBudget());
    return Response.json({ ...report, dryRun: true, cost }, { headers: { "Cache-Control": "no-store" } });
  }
  return Response.json(await importKeywords(siteId, body.content, body.filename, options), { status: 201 });
});
