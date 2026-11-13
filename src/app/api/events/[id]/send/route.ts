import type { NextRequest } from "next/server";
import { sendEventMessages } from "@/lib/crm/outreach";
import { sendSchema } from "@/lib/crm/schemas";
import { apiHandler, readJson } from "@/lib/http";

export const dynamic = "force-dynamic";
/** 200 envois en série peuvent durer plusieurs minutes. */
export const maxDuration = 300;

/** Envoie une invitation, un rappel, un remerciement ou une relance aux invités du public choisi (ou un essai à soi-même). */
export const POST = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/events/[id]/send">) => {
  const { id } = await ctx.params;
  return Response.json(await sendEventMessages(id, sendSchema.parse(await readJson(req))));
});
