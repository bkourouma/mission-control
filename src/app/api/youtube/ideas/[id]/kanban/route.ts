import type { NextRequest } from "next/server";
import { apiHandler, readJson } from "@/lib/http";
import { ideaKanbanSchema, ideaToKanban } from "@/lib/youtube/actions";

export const dynamic = "force-dynamic";

/** Envoie l'idée dans le Kanban d'un projet (carte « À faire »). */
export const POST = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/youtube/ideas/[id]/kanban">) => {
  const { id } = await ctx.params;
  return Response.json(await ideaToKanban(id, ideaKanbanSchema.parse(await readJson(req)).projectId), { status: 201 });
});
