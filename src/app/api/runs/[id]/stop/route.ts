import type { NextRequest } from "next/server";
import { requestStop } from "@/lib/claude-runs";
import { apiHandler } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Arrête un run : immédiat s'il n'a pas démarré, sinon le relais tue Claude au prochain échange. */
export const POST = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/runs/[id]/stop">) => {
  const { id } = await ctx.params;
  return Response.json(await requestStop(id));
});
