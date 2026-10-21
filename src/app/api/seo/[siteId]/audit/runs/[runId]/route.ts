import { apiHandler, notFound } from "@/lib/http";
import { getAudit } from "@/lib/seo/audit/job-queue";

export const dynamic = "force-dynamic";

/** Détail d'un audit du site : `{ run }` (faits du site, réglages utilisés sans identifiants). 404 s'il n'appartient pas à ce site. */
export const GET = apiHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/audit/runs/[runId]">) => {
  const { siteId, runId } = await ctx.params;
  const run = await getAudit(siteId, runId);
  if (!run) throw notFound("Audit");
  return Response.json({ run }, { headers: { "Cache-Control": "no-store" } });
});
