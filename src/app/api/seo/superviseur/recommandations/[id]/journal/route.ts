import { getRecommendationJournal } from "@/lib/seo/superviseur/executeurs/appliquer";
import { json, superviseurHandler } from "@/lib/seo/superviseur/executeurs/http";
import { ACTION_RUN_STATUS_LABELS, KIND_LABELS, STATUS_LABELS } from "@/lib/seo/superviseur/types";

export const dynamic = "force-dynamic";

/**
 * Journal d'une recommandation : ses exécutions (de la plus récente à la plus ancienne) et le journal de chacune.
 *
 *  200 `{ ok, recommendation: { id, status, statusLabel, kind, kindLabel, lastError, claudeRunId, prUrl }, runs: [{ id, kind, kindLabel,
 *      status, statusLabel, startedAt, finishedAt, log, costUsd }] }` ; 404 introuvable.
 */
export const GET = superviseurHandler(async (_req: Request, ctx: RouteContext<"/api/seo/superviseur/recommandations/[id]/journal">) => {
  const { id } = await ctx.params;
  const { recommendation: rec, runs } = await getRecommendationJournal(id);
  return json({
    ok: true,
    recommendation: {
      id: rec.id,
      status: rec.status,
      statusLabel: STATUS_LABELS[rec.status],
      kind: rec.kind,
      kindLabel: KIND_LABELS[rec.kind],
      lastError: rec.lastError,
      claudeRunId: rec.claudeRunId,
      prUrl: rec.prUrl,
    },
    runs: runs.map((r) => ({
      id: r.id,
      kind: r.kind,
      kindLabel: KIND_LABELS[r.kind],
      status: r.status,
      statusLabel: ACTION_RUN_STATUS_LABELS[r.status],
      startedAt: r.startedAt.toISOString(),
      finishedAt: r.finishedAt?.toISOString() ?? null,
      log: r.log,
      costUsd: r.costUsd,
    })),
  });
});
