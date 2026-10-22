import { apiHandler } from "@/lib/http";
import { jsonNoStore, readBoundedJson } from "@/lib/seo/audit/score-route";
import { regenerateRunPdf } from "@/lib/seo/reports/produce";
import { getRun, updateRunSummary } from "@/lib/seo/reports/service";
import { reportSummaryUpdateSchema } from "@/lib/seo/reports/types";
import { SMALL_BODY_MAX_BYTES } from "../../../limits";

export const dynamic = "force-dynamic";

type Ctx = RouteContext<"/api/seo/[siteId]/rapports/[reportId]/runs/[runId]">;

export const GET = apiHandler(async (_req: Request, ctx: Ctx) => {
  const { siteId, reportId, runId } = await ctx.params;
  return jsonNoStore({ run: await getRun(siteId, reportId, runId) });
});

/** Modifie le résumé (refusé une fois le rapport envoyé), puis refait le PDF au mieux, sans attendre d'erreur. */
export const PATCH = apiHandler(async (req: Request, ctx: Ctx) => {
  const { siteId, reportId, runId } = await ctx.params;
  const { summary } = reportSummaryUpdateSchema.parse(await readBoundedJson(req, { maxBytes: SMALL_BODY_MAX_BYTES }));
  await updateRunSummary(siteId, reportId, runId, summary);
  try {
    await regenerateRunPdf(siteId, reportId, runId);
  } catch {
    // Meilleur effort : le résumé est enregistré, le PDF sera refait à l'envoi.
  }
  return jsonNoStore({ run: await getRun(siteId, reportId, runId) });
});
