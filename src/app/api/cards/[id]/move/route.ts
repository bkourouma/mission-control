import type { NextRequest } from "next/server";
import { apiHandler, readJson } from "@/lib/http";
import { moveCard } from "@/lib/projects";
import { cardMoveSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

/** Glisser-déposer : { status, index } = colonne d'arrivée et rang dans cette colonne. */
export const POST = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/cards/[id]/move">) => {
  const { id } = await ctx.params;
  const { status, index } = cardMoveSchema.parse(await readJson(req));
  return Response.json(await moveCard(id, status, index));
});
