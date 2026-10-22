import { apiHandler } from "@/lib/http";
import { jsonNoStore, readBoundedJson } from "@/lib/seo/audit/score-route";
import { deleteReport, getReport, updateReport } from "@/lib/seo/reports/service";
import { reportUpdateSchema } from "@/lib/seo/reports/types";
import { REPORT_BODY_MAX_BYTES } from "../limits";

export const dynamic = "force-dynamic";

type Ctx = RouteContext<"/api/seo/[siteId]/rapports/[reportId]">;

export const GET = apiHandler(async (_req: Request, ctx: Ctx) => {
  const { siteId, reportId } = await ctx.params;
  return jsonNoStore({ report: await getReport(siteId, reportId) });
});

/** Modification partielle (corps validé par `reportUpdateSchema`). */
export const PATCH = apiHandler(async (req: Request, ctx: Ctx) => {
  const { siteId, reportId } = await ctx.params;
  const input = reportUpdateSchema.parse(await readBoundedJson(req, { maxBytes: REPORT_BODY_MAX_BYTES }));
  return jsonNoStore({ report: await updateReport(siteId, reportId, input) });
});

/** Supprime le rapport, ses rapports produits et leurs PDF. */
export const DELETE = apiHandler(async (_req: Request, ctx: Ctx) => {
  const { siteId, reportId } = await ctx.params;
  await deleteReport(siteId, reportId);
  return jsonNoStore({ ok: true });
});
