import type { NextRequest } from "next/server";
import { createRun, listRuns } from "@/lib/claude-runs";
import { apiHandler, readJson } from "@/lib/http";
import { runCreateSchema } from "@/lib/schemas";
import { assertRepoSiteWritable } from "@/lib/seo-keywords";

export const dynamic = "force-dynamic";

/** Les derniers runs de Claude d'un projet. */
export const GET = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/projects/[id]/runs">) => {
  const { id } = await ctx.params;
  return Response.json(await listRuns(id));
});

/** Confie une issue (existante ou à créer) à Claude : le run attend en file que le relais du VPS le prenne. */
export const POST = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/projects/[id]/runs">) => {
  const { id } = await ctx.params;
  const input = runCreateSchema.parse(await readJson(req));
  // Un dépôt relié à un site SEO archivé ne reçoit plus de tâche (refus côté serveur, 400).
  await assertRepoSiteWritable(input.repo);
  return Response.json(await createRun(id, input), { status: 201 });
});
