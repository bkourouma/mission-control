import type { NextRequest } from "next/server";
import { addGuests } from "@/lib/crm/events";
import { guestAddSchema } from "@/lib/crm/schemas";
import { apiHandler, readJson } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Ajoute des invités : prospects choisis un par un et/ou tous ceux qui correspondent aux critères de ciblage. */
export const POST = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/events/[id]/guests">) => {
  const { id } = await ctx.params;
  return Response.json(await addGuests(id, guestAddSchema.parse(await readJson(req))), { status: 201 });
});
