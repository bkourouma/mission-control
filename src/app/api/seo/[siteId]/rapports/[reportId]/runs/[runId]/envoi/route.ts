import { apiHandler } from "@/lib/http";
import { jsonNoStore } from "@/lib/seo/audit/score-route";
import { sendReportRun } from "@/lib/seo/reports/produce";

export const dynamic = "force-dynamic";

/** Envoi manuel du rapport produit (409 s'il est déjà envoyé, 400 sans compte expéditeur ou sans destinataire). */
export const POST = apiHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/rapports/[reportId]/runs/[runId]/envoi">) => {
  const { siteId, reportId, runId } = await ctx.params;
  return jsonNoStore({ run: await sendReportRun(siteId, reportId, runId) });
});
