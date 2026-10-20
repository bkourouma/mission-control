import { apiHandler, HttpError } from "@/lib/http";
import { prisma } from "@/lib/db";
import { requestGscSync, type SyncRefusal } from "@/lib/seo/gsc-import";
import { getGscSyncState } from "@/lib/seo/gsc-queries";

export const dynamic = "force-dynamic";

/** Réponse HTTP (code + message français) de chaque refus de la relance manuelle. */
const REFUSALS: Record<SyncRefusal, { status: number; message: string }> = {
  "not-found": { status: 404, message: "Site introuvable." },
  archived: { status: 400, message: "Ce site est archivé : plus aucune mise à jour n'est faite." },
  "no-property": { status: 400, message: "Aucune propriété Search Console n'est configurée pour ce site : renseignez-la dans les paramètres." },
  "not-configured": { status: 503, message: "Search Console n'est pas configuré sur le serveur (GSC_CREDENTIALS manquant)." },
  "already-running": { status: 409, message: "Une collecte Search Console est déjà en cours pour ce site." },
};

/**
 * Relance « maintenant » la collecte Search Console d'un site. La ligne du journal (RUNNING) est créée avant de répondre ;
 * l'import se poursuit en tâche de fond (suivre l'avancement dans le journal des collectes).
 */
export const POST = apiHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/search-console/sync">) => {
  const { siteId } = await ctx.params;
  const result = await requestGscSync(siteId);
  if (!result.started) {
    const refusal = REFUSALS[result.reason ?? "already-running"];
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
