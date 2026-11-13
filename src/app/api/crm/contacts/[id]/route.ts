import type { NextRequest } from "next/server";
import { deleteContact, getContactDetail, updateContact } from "@/lib/crm/contacts";
import { contactPatchSchema } from "@/lib/crm/schemas";
import { apiHandler, readJson } from "@/lib/http";

export const dynamic = "force-dynamic";

export const GET = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/crm/contacts/[id]">) => {
  const { id } = await ctx.params;
  return Response.json(await getContactDetail(id));
});

export const PATCH = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/crm/contacts/[id]">) => {
  const { id } = await ctx.params;
  return Response.json(await updateContact(id, contactPatchSchema.parse(await readJson(req))));
});

/** Suppression définitive (droit à l'effacement) : le prospect, son historique et ses participations disparaissent. */
export const DELETE = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/crm/contacts/[id]">) => {
  const { id } = await ctx.params;
  await deleteContact(id);
  return new Response(null, { status: 204 });
});
