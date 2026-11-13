import type { NextRequest } from "next/server";
import { closeEvent } from "@/lib/crm/events";
import { apiHandler } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Clôture : l'événement passe en « Terminé », les confirmés non pointés deviennent « Absents ». */
export const POST = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/events/[id]/close">) => {
  const { id } = await ctx.params;
  return Response.json(await closeEvent(id));
});
