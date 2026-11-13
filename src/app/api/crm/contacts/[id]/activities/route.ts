import type { NextRequest } from "next/server";
import { addActivity } from "@/lib/crm/contacts";
import { activityCreateSchema } from "@/lib/crm/schemas";
import { apiHandler, readJson } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Consigne une note, un appel, un e-mail ou un rendez-vous dans l'historique du prospect. */
export const POST = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/crm/contacts/[id]/activities">) => {
  const { id } = await ctx.params;
  await addActivity(id, activityCreateSchema.parse(await readJson(req)));
  return new Response(null, { status: 204 });
});
