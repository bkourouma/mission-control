import { apiHandler, HttpError } from "@/lib/http";
import { prisma } from "@/lib/db";
import { requestGscSync } from "@/lib/seo/gsc-import";
import { GSC_SYNC_REFUSALS } from "@/lib/seo/gsc-refusals";
import { getGscSyncState } from "@/lib/seo/gsc-queries";

export const dynamic = "force-dynamic";

/**
 * Relance « maintenant » la collecte Search Console d'un site. La ligne du journal (RUNNING) est créée avant de répondre ;
 * l'import se poursuit en tâche de fond (suivre l'avancement dans le journal des collectes).
 */
export const POST = apiHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/search-console/sync">) => {
  const { siteId } = await ctx.params;
  const result = await requestGscSync(siteId);
  if (!result.started) {
    const refusal = GSC_SYNC_REFUSALS[result.reason ?? "already-running"];
    throw new HttpError(refusal.status, refusal.message);
  }
  return Response.json({ started: true, runId: result.runId }, { status: 202 });
});

/** État de collecte léger du site (dernière collecte, statut, reprise du backfill) : aucune lecture lourde. */
export const GET = apiHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/search-console/sync">) => {
  const { siteId } = await ctx.params;
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true } });
  if (!site) throw new HttpError(404, "Site introuvable.");
  return Response.json(await getGscSyncState(siteId), { headers: { "Cache-Control": "no-store" } });
});
