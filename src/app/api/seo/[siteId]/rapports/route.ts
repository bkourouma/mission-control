import { apiHandler } from "@/lib/http";
import { jsonNoStore, readBoundedJson } from "@/lib/seo/audit/score-route";
import { createReport, listReports } from "@/lib/seo/reports/service";
import { reportCreateSchema } from "@/lib/seo/reports/types";
import { REPORT_BODY_MAX_BYTES } from "./limits";

export const dynamic = "force-dynamic";

/** Rapports du site, du plus récent au plus ancien, chacun avec son dernier rapport produit : `{ reports }`. */
export const GET = apiHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/rapports">) => {
  const { siteId } = await ctx.params;
  return jsonNoStore({ reports: await listReports(siteId) });
});

/** Crée un rapport (corps validé par `reportCreateSchema`) : 201 avec `{ report }`. */
export const POST = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/rapports">) => {
  const { siteId } = await ctx.params;
  const input = reportCreateSchema.parse(await readBoundedJson(req, { maxBytes: REPORT_BODY_MAX_BYTES }));
  return jsonNoStore({ report: await createReport(siteId, input) }, 201);
});
