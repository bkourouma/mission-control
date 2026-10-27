import { requireIngestToken } from "@/lib/auth";
import { recordReport } from "@/lib/claude-runs";
import { apiHandler, readJson } from "@/lib/http";
import { runReportSchema } from "@/lib/schemas";
import { onClaudeRunFinished } from "@/lib/seo/superviseur/executeurs/retour-run";

export const dynamic = "force-dynamic";

/**
 * Rapport du relais sur un run  (Authorization: Bearer <INGEST_TOKEN>)
 *
 *  POST {"events":[…lignes brutes du flux stream-json, ou {"type":"log","message":"…"} pour les étapes du relais…],
 *        "status":"RUNNING"|"SUCCESS"|"FAILED"|"STOPPED",   (facultatif)
 *        "issueNumber":12,"issueUrl":"https://…","branch":"claude/issue-12","prUrl":"https://…","error":"…"}   (facultatifs)
 *   → {"ok":true,"status":"RUNNING","stop":false}
 *
 *  - Tous les champs sont facultatifs : un corps {} est un simple battement de cœur. À envoyer au moins toutes les
 *    30 s tant que Claude tourne (au-delà de 3 min de silence, le dashboard peut déclarer le run abandonné).
 *  - Les événements sont normalisés et numérotés ici ; les secrets courants sont masqués avant stockage. 200 au plus par envoi.
 *  - `stop:true` → le relais doit tuer Claude, puis rapporter status « STOPPED ».
 *  - Un run terminé (SUCCESS / FAILED / STOPPED) ne change plus de statut.
 */
export const POST = apiHandler(async (req: Request, ctx: RouteContext<"/api/ingest/runs/[id]">) => {
  requireIngestToken(req);
  const { id } = await ctx.params;
  const { status, stop } = await recordReport(id, runReportSchema.parse(await readJson(req)));
  if (status !== "QUEUED" && status !== "RUNNING") await onClaudeRunFinished(id).catch(() => undefined); // le suivi des recommandations ne doit jamais faire échouer la route
  return Response.json({ ok: true, status, stop });
});
