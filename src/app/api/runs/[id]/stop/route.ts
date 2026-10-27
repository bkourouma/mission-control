import type { NextRequest } from "next/server";
import { requestStop } from "@/lib/claude-runs";
import { apiHandler } from "@/lib/http";
import { onClaudeRunFinished } from "@/lib/seo/superviseur/executeurs/retour-run";

export const dynamic = "force-dynamic";

/** Arrête un run : immédiat s'il n'a pas démarré, sinon le relais tue Claude au prochain échange. */
export const POST = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/runs/[id]/stop">) => {
  const { id } = await ctx.params;
  const run = await requestStop(id);
  await onClaudeRunFinished(id).catch(() => undefined); // le suivi des recommandations ne doit jamais faire échouer la route
  return Response.json(run);
});
