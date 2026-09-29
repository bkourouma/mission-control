import type { NextRequest } from "next/server";
import { apiHandler, readJson } from "@/lib/http";
import { createCard } from "@/lib/projects";
import { cardCreateSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

/** Ajoute une carte en bas de sa colonne (peut être liée à un email : `emailId`). */
export const POST = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/projects/[id]/cards">) => {
  const { id } = await ctx.params;
  return Response.json(await createCard(id, cardCreateSchema.parse(await readJson(req))), { status: 201 });
});
