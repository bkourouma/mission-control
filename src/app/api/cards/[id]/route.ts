import type { NextRequest } from "next/server";
import { apiHandler, readJson } from "@/lib/http";
import { deleteCard, updateCard } from "@/lib/projects";
import { cardPatchSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

export const PATCH = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/cards/[id]">) => {
  const { id } = await ctx.params;
  return Response.json(await updateCard(id, cardPatchSchema.parse(await readJson(req))));
});

export const DELETE = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/cards/[id]">) => {
  const { id } = await ctx.params;
  await deleteCard(id);
  return new Response(null, { status: 204 });
});
