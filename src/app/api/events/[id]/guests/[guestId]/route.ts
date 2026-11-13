import type { NextRequest } from "next/server";
import { patchGuest, removeGuest } from "@/lib/crm/events";
import { guestPatchSchema } from "@/lib/crm/schemas";
import { apiHandler, readJson } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Réponse saisie à la main (appel, WhatsApp), pointage le jour J, accompagnants, note. */
export const PATCH = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/events/[id]/guests/[guestId]">) => {
  const { id, guestId } = await ctx.params;
  await patchGuest(id, guestId, guestPatchSchema.parse(await readJson(req)));
  return new Response(null, { status: 204 });
});

export const DELETE = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/events/[id]/guests/[guestId]">) => {
  const { id, guestId } = await ctx.params;
  await removeGuest(id, guestId);
  return new Response(null, { status: 204 });
});
