import type { NextRequest } from "next/server";
import { createRun, listRuns } from "@/lib/claude-runs";
import { apiHandler, readJson } from "@/lib/http";
import { runCreateSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

/** Les derniers runs de Claude d'un projet. */
export const GET = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/projects/[id]/runs">) => {
  const { id } = await ctx.params;
  return Response.json(await listRuns(id));
});

/** Confie une issue (existante ou à créer) à Claude : le run attend en file que le relais du VPS le prenne. */
export const POST = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/projects/[id]/runs">) => {
  const { id } = await ctx.params;
  return Response.json(await createRun(id, runCreateSchema.parse(await readJson(req))), { status: 201 });
});
