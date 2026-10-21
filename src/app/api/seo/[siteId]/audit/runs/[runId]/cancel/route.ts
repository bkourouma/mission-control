import { apiHandler, HttpError } from "@/lib/http";
import { cancelAudit } from "@/lib/seo/audit/job-queue";

export const dynamic = "force-dynamic";

/** Annule un audit en file ou en cours : `{ run }`. 404 s'il n'est pas à ce site, 409 s'il est déjà terminé. */
export const POST = apiHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/audit/runs/[runId]/cancel">) => {
  const { siteId, runId } = await ctx.params;
  const result = await cancelAudit(siteId, runId);
  if (!result.ok) throw new HttpError(result.status, result.message);
  return Response.json({ run: result.audit }, { headers: { "Cache-Control": "no-store" } });
});
