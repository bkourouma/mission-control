import type { NextRequest } from "next/server";
import { apiHandler, readJson } from "@/lib/http";
import { deleteProject, getProject, updateProject } from "@/lib/projects";
import { projectPatchSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

/** Un projet et toutes ses cartes (le tableau Kanban). */
export const GET = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/projects/[id]">) => {
  const { id } = await ctx.params;
  return Response.json(await getProject(id));
});

export const PATCH = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/projects/[id]">) => {
  const { id } = await ctx.params;
  return Response.json(await updateProject(id, projectPatchSchema.parse(await readJson(req))));
});

export const DELETE = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/projects/[id]">) => {
  const { id } = await ctx.params;
  await deleteProject(id);
  return new Response(null, { status: 204 });
});
