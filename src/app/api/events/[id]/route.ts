import type { NextRequest } from "next/server";
import { deleteEvent, getEventDetail, updateEvent } from "@/lib/crm/events";
import { eventPatchSchema } from "@/lib/crm/schemas";
import { apiHandler, readJson } from "@/lib/http";

export const dynamic = "force-dynamic";

export const GET = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/events/[id]">) => {
  const { id } = await ctx.params;
  return Response.json(await getEventDetail(id));
});

export const PATCH = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/events/[id]">) => {
  const { id } = await ctx.params;
  return Response.json(await updateEvent(id, eventPatchSchema.parse(await readJson(req))));
});

export const DELETE = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/events/[id]">) => {
  const { id } = await ctx.params;
  await deleteEvent(id);
  return new Response(null, { status: 204 });
});
